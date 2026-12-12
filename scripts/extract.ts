/**
 * Extracts albaranes from local files with an extractor profile, outside the
 * web app. Useful to try a model or a prompt on real scans before the job
 * pipeline exists, and later for the evaluation harness.
 *
 *   pnpm extract <file-or-folder>... [--extractor env-default] [--out .extractions]
 *                [--dpi 250] [--limit 10] [--concurrency 2]
 *
 * Settings and Acme's tax ids come from the database (run `pnpm db:start`).
 * One JSON file per document is written to --out, which is git-ignored because
 * it holds personal data. The terminal only shows counts, never extracted values.
 * A document that fails never stops the others.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { config } from "dotenv";

config({ path: [".env.local", ".env"], quiet: true });

const SUPPORTED_EXTENSIONS = new Set([".pdf", ".jpg", ".jpeg", ".png", ".tif", ".tiff", ".webp", ".heic"]);

async function collectFiles(inputs: string[]): Promise<string[]> {
  const files: string[] = [];
  for (const input of inputs) {
    const info = await stat(input);
    if (info.isDirectory()) {
      const entries = await readdir(input, { recursive: true, withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() && SUPPORTED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
          files.push(path.join(entry.parentPath, entry.name));
        }
      }
    } else {
      files.push(input);
    }
  }
  return [...new Set(files)].sort();
}

function madridToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());
}

async function runPool<T>(items: T[], concurrency: number, work: (item: T, index: number) => Promise<void>) {
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      await work(items[index], index);
    }
  });
  await Promise.all(workers);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      extractor: { type: "string" },
      out: { type: "string", default: ".extractions" },
      dpi: { type: "string" },
      limit: { type: "string" },
      concurrency: { type: "string", default: "2" },
    },
  });
  if (positionals.length === 0) {
    console.error(
      "Usage: pnpm extract <file-or-folder>... [--extractor <id>] [--out .extractions] [--dpi 250] [--limit N] [--concurrency 2]",
    );
    process.exit(1);
  }

  // Imported after dotenv has loaded the env file.
  const { getServerEnv } = await import("@/lib/config/env");
  const { defaultExtractorIds, resolveExtractor } = await import("@/lib/config/extractors");
  const { loadSettings, loadCompanyEntities } = await import("@/lib/config/settings-store");
  const { createServiceClient } = await import("@/lib/supabase/service");
  const { createLlmProvider } = await import("@/lib/extraction/llm/factory");
  const { LlmExtractor } = await import("@/lib/extraction/llm/llm-extractor");
  const { ExtractionError } = await import("@/lib/extraction/types");
  const { renderDocument, RenderError } = await import("@/lib/preprocess/render");
  const { createLogger } = await import("@/lib/log");
  const Decimal = (await import("decimal.js")).default;

  const env = getServerEnv();
  const supabase = createServiceClient();
  let settings;
  let entities;
  try {
    settings = await loadSettings(supabase);
    entities = await loadCompanyEntities(supabase);
  } catch (error) {
    console.error(`Could not read settings from the database. Is it running (pnpm db:start)?\n${String(error)}`);
    process.exit(1);
  }

  const extractorId = values.extractor ?? defaultExtractorIds(settings, env).primary;
  if (!extractorId) {
    console.error("No extractor configured. Set LLM_PROVIDER and LLM_MODEL in .env.local, or pass --extractor.");
    process.exit(1);
  }
  const profile = resolveExtractor(extractorId, settings, env);
  if (profile.kind !== "llm" || !profile.llm) {
    console.error(`Extractor "${profile.id}" is of kind "${profile.kind}", which this script cannot run yet.`);
    process.exit(1);
  }
  const extractor = new LlmExtractor(profile, createLlmProvider(profile.llm));

  const dpi = values.dpi ? Number(values.dpi) : settings.preprocess.renderDpi;
  const concurrency = Math.max(1, Number(values.concurrency));
  let files = await collectFiles(positionals);
  if (values.limit) files = files.slice(0, Number(values.limit));
  const outDir = path.resolve(values.out!);
  await mkdir(outDir, { recursive: true });

  const ctx = {
    settings,
    ownTaxIds: entities.filter((entity) => entity.active).map((entity) => entity.nif),
    today: madridToday(),
    logger: process.env.LOG_LEVEL ? createLogger({ script: "extract" }) : undefined,
  };

  console.log(
    `Extractor ${profile.id} (${profile.llm.provider}, ${profile.dataResidency}) · ${files.length} file(s) · ${dpi} dpi · output ${path.relative(process.cwd(), outDir) || "."}`,
  );

  const summary = { ok: 0, failed: 0, tokensIn: 0, tokensOut: 0, cost: new Decimal(0), currency: null as string | null };

  await runPool(files, concurrency, async (file, index) => {
    const label = `[${index + 1}/${files.length}] ${path.relative(process.cwd(), file)}`;
    const bytes = await readFile(file);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const outFile = path.join(outDir, `${sha256.slice(0, 16)}.json`);
    const record: Record<string, unknown> = { file: path.resolve(file), sha256, extractedAt: new Date().toISOString() };

    try {
      const rendered = await renderDocument(bytes, { dpi });
      record.fileType = rendered.fileType;
      record.pages = rendered.pages.map(({ pageNumber, widthPx, heightPx, dpi: pageDpi }) => ({
        pageNumber,
        widthPx,
        heightPx,
        dpi: pageDpi,
      }));
      const result = await extractor.extract({ docType: "albaran", pages: rendered.pages }, ctx);
      record.status = "ok";
      record.result = result;

      const { meta } = result;
      summary.ok += 1;
      summary.tokensIn += meta.tokensIn;
      summary.tokensOut += meta.tokensOut;
      if (meta.estimatedCost) {
        summary.cost = summary.cost.plus(meta.estimatedCost);
        summary.currency = meta.costCurrency;
      }
      const errors = result.issues.filter((issue) => issue.severity === "error").length;
      const warnings = result.issues.filter((issue) => issue.severity === "warning").length;
      console.log(
        [
          "ok  ",
          `subtype=${result.data.subtype.value ?? "?"}`,
          `lines=${result.data.lines.length}`,
          `issues=${errors}e/${warnings}w`,
          `conf=${result.overallConfidence.toFixed(2)}`,
          `tokens=${meta.tokensIn}/${meta.tokensOut}`,
          meta.estimatedCost ? `cost=${meta.estimatedCost} ${meta.costCurrency}` : "cost=?",
          `${(meta.latencyMs / 1000).toFixed(1)}s`,
          label,
        ].join("  "),
      );
    } catch (error) {
      summary.failed += 1;
      if (error instanceof ExtractionError) {
        record.error = { code: error.code, message: error.message, retryable: error.retryable, meta: error.meta ?? null };
        summary.tokensIn += error.meta?.tokensIn ?? 0;
        summary.tokensOut += error.meta?.tokensOut ?? 0;
      } else if (error instanceof RenderError) {
        record.error = { code: `render_${error.code}`, message: error.message, retryable: false };
      } else {
        record.error = { code: "unexpected", message: error instanceof Error ? error.message : String(error), retryable: false };
      }
      record.status = "error";
      const failure = record.error as { code: string; message: string };
      console.log(`FAIL  ${failure.code}: ${failure.message}  ${label}`);
    }

    await writeFile(outFile, `${JSON.stringify(record, null, 2)}\n`);
  });

  const cost = summary.currency ? `${summary.cost.toFixed(4)} ${summary.currency}` : "unknown (set LLM_PRICE_* to estimate)";
  console.log(
    `\nDone: ${summary.ok} ok, ${summary.failed} failed · tokens in/out ${summary.tokensIn}/${summary.tokensOut} · estimated cost ${cost}`,
  );
  if (summary.failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
