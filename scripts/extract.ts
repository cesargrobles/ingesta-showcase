/**
 * Runs stage 0 (Preproceso) and extraction on local files, outside the web
 * app. Useful to try a model or a prompt on real scans before the job
 * pipeline exists, and later for the evaluation harness.
 *
 *   pnpm extract <file-or-folder>... [--extractor env-default] [--out .extractions]
 *                [--limit 10] [--concurrency 2] [--no-analysis] [--only-preprocess] [--force]
 *
 * For each file: hash (exact duplicates are skipped), render, analyze the
 * pages (rotation, legibility, document boundaries, type), then extract each
 * document found. Illegible documents are not extracted.
 *
 *   --no-analysis      skip the page analyzer: no rotation fix, no split, no legibility gate
 *   --only-preprocess  stop after stage 0
 *   --force            also extract documents the analyzer did not classify as albaranes
 *
 * Settings and Acme's tax ids come from the database (run `pnpm db:start`).
 * One JSON file per input file is written to --out, which is git-ignored
 * because it holds personal data. The terminal only shows counts, never
 * extracted values. A file that fails never stops the others.
 */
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
      limit: { type: "string" },
      concurrency: { type: "string", default: "2" },
      "no-analysis": { type: "boolean", default: false },
      "only-preprocess": { type: "boolean", default: false },
      force: { type: "boolean", default: false },
    },
  });
  if (positionals.length === 0) {
    console.error(
      "Usage: pnpm extract <file-or-folder>... [--extractor <id>] [--out .extractions] [--limit N] [--concurrency 2] [--no-analysis] [--only-preprocess] [--force]",
    );
    process.exit(1);
  }

  // Imported after dotenv has loaded the env file.
  const { getServerEnv } = await import("@/lib/config/env");
  const { defaultExtractorIds, resolveExtractor } = await import("@/lib/config/extractors");
  const { loadSettings, loadCompanyEntities } = await import("@/lib/config/settings-store");
  const { createServiceClient } = await import("@/lib/supabase/service");
  const { createExtractor, createPageAnalyzer } = await import("@/lib/extraction/factory");
  const { ExtractionError } = await import("@/lib/extraction/types");
  const { sha256Hex } = await import("@/lib/preprocess/image-ops");
  const { preprocessDocument } = await import("@/lib/preprocess/preprocess");
  const { RenderError } = await import("@/lib/preprocess/render");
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
  const extractor = createExtractor(profile);
  const analyzerProfile = resolveExtractor(settings.preprocess.analyzer ?? extractorId, settings, env);
  const analyzer = values["no-analysis"] ? null : createPageAnalyzer(analyzerProfile);

  const concurrency = Math.max(1, Number(values.concurrency));
  let files = await collectFiles(positionals);
  if (values.limit) files = files.slice(0, Number(values.limit));
  const outDir = path.resolve(values.out!);
  await mkdir(outDir, { recursive: true });

  const logger = process.env.LOG_LEVEL ? createLogger({ script: "extract" }) : undefined;
  const ctx = {
    settings,
    ownTaxIds: entities.filter((entity) => entity.active).map((entity) => entity.nif),
    today: madridToday(),
    logger,
  };

  console.log(
    `Extractor ${profile.id} (${profile.dataResidency}) · analyzer ${analyzer ? analyzerProfile.id : "off"} · ${files.length} file(s) · ${settings.preprocess.renderDpi} dpi · output ${path.relative(process.cwd(), outDir) || "."}`,
  );

  const summary = {
    extracted: 0,
    illegible: 0,
    skipped: 0,
    failed: 0,
    duplicates: 0,
    tokensIn: 0,
    tokensOut: 0,
    cost: new Decimal(0),
    currency: null as string | null,
  };
  const spend = (usage: { tokensIn?: number; tokensOut?: number; estimatedCost?: string | null; costCurrency?: string | null }) => {
    summary.tokensIn += usage.tokensIn ?? 0;
    summary.tokensOut += usage.tokensOut ?? 0;
    if (usage.estimatedCost) {
      summary.cost = summary.cost.plus(usage.estimatedCost);
      summary.currency = usage.costCurrency ?? summary.currency;
    }
  };
  const failure = (error: unknown) => {
    if (error instanceof ExtractionError) {
      spend(error.meta ?? {});
      return { code: error.code, message: error.message, retryable: error.retryable, meta: error.meta ?? null };
    }
    if (error instanceof RenderError) return { code: `render_${error.code}`, message: error.message, retryable: false };
    return { code: "unexpected", message: error instanceof Error ? error.message : String(error), retryable: false };
  };

  /** First file seen with each hash, to skip exact duplicates. */
  const seen = new Map<string, string>();

  await runPool(files, concurrency, async (file, index) => {
    const label = `[${index + 1}/${files.length}] ${path.relative(process.cwd(), file)}`;
    const bytes = await readFile(file);
    const sha256 = sha256Hex(bytes);
    const outFile = path.join(outDir, `${sha256.slice(0, 16)}.json`);

    const original = seen.get(sha256);
    if (original) {
      summary.duplicates += 1;
      console.log(`DUP   same content as ${path.relative(process.cwd(), original)}  ${label}`);
      return;
    }
    seen.set(sha256, file);

    const record: Record<string, unknown> = { file: path.resolve(file), sha256, processedAt: new Date().toISOString() };
    try {
      const pre = await preprocessDocument(bytes, { settings, analyzer, logger });
      if (pre.analysis) spend(pre.analysis);
      record.fileType = pre.fileType;
      record.pageCount = pre.pageCount;
      record.analysis = pre.analysis;

      const parts: Record<string, unknown>[] = [];
      record.parts = parts;
      for (const part of pre.parts) {
        const partLabel = pre.parts.length > 1 ? `${label} · doc ${part.index} (p. ${part.pageStart}–${part.pageEnd})` : label;
        const rotations = part.pages.filter((page) => page.rotationApplied !== 0).length;
        const facts = [
          `type=${part.docType ?? "?"}${part.albaranSubtype ? `/${part.albaranSubtype}` : ""}`,
          `rotated=${rotations}/${part.pages.length}`,
          `legibility=${part.pages.map((page) => (page.blank ? "blank" : (page.legibility ?? "?"))).join(",")}`,
        ];
        const partRecord: Record<string, unknown> = {
          index: part.index,
          pageStart: part.pageStart,
          pageEnd: part.pageEnd,
          docType: part.docType,
          albaranSubtype: part.albaranSubtype,
          classificationConfidence: part.classificationConfidence,
          classificationReason: part.classificationReason,
          illegible: part.illegible,
          pages: part.pages.map((page) => ({
            pageNumber: page.pageNumber,
            rotationApplied: page.rotationApplied,
            rotationUncertain: page.rotationUncertain,
            blank: page.blank,
            legibility: page.legibility,
            legibilityReason: page.legibilityReason,
            widthPx: page.image.widthPx,
            heightPx: page.image.heightPx,
          })),
        };
        parts.push(partRecord);

        if (part.illegible) {
          partRecord.status = "illegible";
          summary.illegible += 1;
          console.log(`ILEG  ${part.illegible.code}  ${facts.join("  ")}  ${partLabel}`);
          continue;
        }
        if (values["only-preprocess"]) {
          partRecord.status = "preprocessed";
          console.log(`pre   ${facts.join("  ")}  ${partLabel}`);
          continue;
        }
        if (part.docType && part.docType !== "albaran" && !values.force) {
          partRecord.status = "skipped";
          summary.skipped += 1;
          console.log(`SKIP  not an albarán  ${facts.join("  ")}  ${partLabel}`);
          continue;
        }

        try {
          const pages = part.pages.filter((page) => !page.blank).map((page) => page.image);
          const result = await extractor.extract({ docType: "albaran", pages }, ctx);
          spend(result.meta);
          partRecord.status = "ok";
          partRecord.result = result;
          summary.extracted += 1;
          const errors = result.issues.filter((issue) => issue.severity === "error").length;
          const warnings = result.issues.filter((issue) => issue.severity === "warning").length;
          console.log(
            [
              "ok  ",
              ...facts,
              `subtype=${result.data.subtype.value ?? "?"}`,
              `lines=${result.data.lines.length}`,
              `issues=${errors}e/${warnings}w`,
              `conf=${result.overallConfidence.toFixed(2)}`,
              result.meta.estimatedCost ? `cost=${result.meta.estimatedCost}` : "cost=?",
              `${(result.meta.latencyMs / 1000).toFixed(1)}s`,
              partLabel,
            ].join("  "),
          );
        } catch (error) {
          const failed = failure(error);
          partRecord.status = "error";
          partRecord.error = failed;
          summary.failed += 1;
          console.log(`FAIL  ${failed.code}: ${failed.message}  ${partLabel}`);
        }
      }
    } catch (error) {
      const failed = failure(error);
      record.status = "error";
      record.error = failed;
      summary.failed += 1;
      console.log(`FAIL  ${failed.code}: ${failed.message}  ${label}`);
    }

    await writeFile(outFile, `${JSON.stringify(record, null, 2)}\n`);
  });

  const cost = summary.currency ? `${summary.cost.toFixed(4)} ${summary.currency}` : "unknown (set LLM_PRICE_* to estimate)";
  console.log(
    `\nDone: ${summary.extracted} extracted, ${summary.illegible} illegible, ${summary.skipped} skipped, ${summary.failed} failed, ${summary.duplicates} duplicate file(s) · tokens in/out ${summary.tokensIn}/${summary.tokensOut} · estimated cost ${cost}`,
  );
  if (summary.failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
