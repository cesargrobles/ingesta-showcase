import { describe, expect, it } from "vitest";
import { parseServerEnv } from "@/lib/config/env";
import { DOCUMENT_STATUSES } from "@/lib/domain/document";
import { canTransition, phaseForStatus, retryStatusFor, STATUS_TRANSITIONS } from "@/lib/domain/status";
import { ExtractionError, type ExtractionResult, type Extractor } from "@/lib/extraction/types";
import { retryDelaySeconds } from "@/lib/jobs/queue";
import { silentLogger } from "@/lib/log";
import { DOCUMENT_ERROR_CODES } from "@/lib/pipeline/errors";
import { PIPELINE_STAGES } from "@/lib/pipeline/stages";
import { pageImagePath } from "@/lib/pipeline/stages/preprocess-stage";
import { runWorker } from "@/lib/pipeline/worker";
import type { PageAnalyzer } from "@/lib/preprocess/analyzer";
import type { WordReader } from "@/lib/source/word-reader";
import { es } from "@/i18n/es";
import { albaran, field } from "../extraction/fixtures";
import { FakeAnalyzer, pagePng, pdfOf } from "../preprocess/helpers";
import { MemoryQueue, MemoryStore } from "./memory";

const ENV = parseServerEnv({
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "publishable",
  SUPABASE_SECRET_KEY: "secret",
  LLM_PROVIDER: "anthropic",
  LLM_MODEL: "test-model",
  LLM_API_KEY_ENV: "TEST_API_KEY",
});
const ENV_WITHOUT_EXTRACTOR = parseServerEnv({
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "publishable",
  SUPABASE_SECRET_KEY: "secret",
});

/** A real timer tick, so running jobs get the event loop while the worker waits. */
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 1));

function extractionResult(overrides: Partial<ExtractionResult> = {}): ExtractionResult {
  return {
    data: albaran({ totalAmount: field("387.71", "TOTAL: EUR 387,71") }),
    rawOutput: { raw: true },
    issues: [],
    overallConfidence: 0.93,
    meta: {
      extractorProfile: "env-default",
      extractorKind: "llm",
      provider: "anthropic",
      model: "test-model",
      promptVersion: "albaran-v1",
      schemaVersion: "albaran-v1",
      inputStrategy: "page_images",
      dataResidency: "non_eu",
      tokensIn: 1000,
      tokensOut: 200,
      pagesProcessed: 1,
      estimatedCost: "0.008000",
      costCurrency: "USD",
      latencyMs: 12,
      attempts: 1,
    },
    ...overrides,
  };
}

/** Replays results or errors in order (the last one repeats) and records the pages it was shown. */
class FakeExtractor implements Extractor {
  readonly profileId = "env-default";
  readonly calls: number[][] = [];

  constructor(private readonly script: (ExtractionResult | Error)[] = [extractionResult()]) {}

  async extract(input: { pages: { pageNumber: number }[] }): Promise<ExtractionResult> {
    this.calls.push(input.pages.map((page) => page.pageNumber));
    const next = this.script.length > 1 ? this.script.shift()! : this.script[0];
    if (next instanceof Error) throw next;
    return next;
  }
}

function run(
  store: MemoryStore,
  queue: MemoryQueue,
  parts: { analyzer?: PageAnalyzer; extractor?: Extractor; extractors?: Record<string, Extractor>; env?: typeof ENV; wordReader?: WordReader | null } = {},
) {
  const analyzer = parts.analyzer ?? new FakeAnalyzer();
  const extractor = parts.extractor ?? new FakeExtractor();
  return runWorker({
    store,
    queue,
    stages: PIPELINE_STAGES,
    env: parts.env ?? ENV,
    logger: silentLogger,
    workerId: "worker-test",
    stopWhenIdle: true,
    sleep: tick,
    dependencies: {
      createExtractor: (profile) => parts.extractors?.[profile.id] ?? extractor,
      createPageAnalyzer: () => analyzer,
      // Real OCR is tested on its own; here it would only slow every test down.
      createWordReader: () => parts.wordReader ?? null,
      readApiKey: () => "test-key",
      today: () => "2026-12-12",
    },
  });
}

async function upload(store: MemoryStore, queue: MemoryQueue, pages: string[], overrides = {}) {
  const pngs = await Promise.all(pages.map((label) => pagePng(label)));
  const doc = store.addUpload(pngs.length === 1 ? pngs[0] : await pdfOf(pngs), overrides);
  await queue.enqueue({ type: "preprocess", documentId: doc.id });
  return doc;
}

describe("status machine", () => {
  it("defines transitions for every status and only between known statuses", () => {
    expect(Object.keys(STATUS_TRANSITIONS).sort()).toEqual([...DOCUMENT_STATUSES].sort());
    for (const targets of Object.values(STATUS_TRANSITIONS)) {
      for (const target of targets) expect(DOCUMENT_STATUSES).toContain(target);
    }
  });

  it("allows the pipeline path and refuses shortcuts", () => {
    expect(canTransition("uploaded", "preprocessing")).toBe(true);
    expect(canTransition("preprocessing", "illegible")).toBe(true);
    expect(canTransition("preprocessing", "split")).toBe(true);
    expect(canTransition("extracting", "extracted")).toBe(true);
    expect(canTransition("illegible", "queued")).toBe(true);
    // No skipping extraction, no leaving a split parent, no validating unreviewed work in progress.
    expect(canTransition("uploaded", "extracted")).toBe(false);
    expect(canTransition("split", "queued")).toBe(false);
    expect(canTransition("extracting", "validated")).toBe(false);
    expect(canTransition("illegible", "extracted")).toBe(false);
  });

  it("maps statuses to phases and failed stages to their retry status", () => {
    expect(phaseForStatus("uploaded")).toBe("upload");
    expect(phaseForStatus("illegible")).toBe("preprocess");
    expect(phaseForStatus("in_review")).toBe("extract");
    expect(phaseForStatus("failed")).toBeNull();
    expect(retryStatusFor("extract")).toBe("queued");
    expect(retryStatusFor("preprocess")).toBe("uploaded");
    expect(canTransition("failed", retryStatusFor("extract"))).toBe(true);
  });

  it("backs off exponentially with a cap", () => {
    const middle = () => 0.5;
    expect([1, 2, 3, 4, 9].map((attempt) => retryDelaySeconds(attempt, middle))).toEqual([30, 120, 480, 900, 900]);
    expect(retryDelaySeconds(1, () => 0)).toBe(23);
    expect(retryDelaySeconds(1, () => 1)).toBe(38);
  });

  it("has a Spanish text for every document error code", () => {
    for (const code of DOCUMENT_ERROR_CODES) expect(es.documentError[code]).toBeTruthy();
  });
});

describe("pipeline", () => {
  it("takes an uploaded file through preprocessing and extraction", async () => {
    const store = new MemoryStore();
    const queue = new MemoryQueue();
    const extractor = new FakeExtractor();
    const doc = await upload(store, queue, ["ALBARAN 1"]);

    const summary = await run(store, queue, { extractor });

    expect(summary).toEqual({ succeeded: 2, retried: 0, failed: 0 });
    expect(store.history(doc.id)).toEqual(["uploaded>preprocessing", "preprocessing>queued", "queued>extracting", "extracting>extracted"]);
    const result = store.documents.get(doc.id)!;
    expect(result).toMatchObject({
      status: "extracted",
      current_phase: "extract",
      page_count: 1,
      mime_type: "image/png",
      doc_type: "albaran",
      doc_subtype: "A",
      doc_type_source: "auto",
      supplier_nif: "B12345674",
      document_number: "500123",
      document_date: "2026-05-27",
      order_number: "P26/000120",
      obra: "23/002-00",
      total_amount: "387.71",
      currency: "EUR",
      overall_confidence: 0.93,
    });
    expect(result.preprocess_meta).toMatchObject({ analyzerProfile: "fake", calls: 1 });

    // The page image is stored upright and the extractor read it from storage.
    expect(store.pageImages.has(pageImagePath(doc.id, 1))).toBe(true);
    expect(extractor.calls).toEqual([[1]]);
    const [extraction] = store.extractions;
    expect(result.current_extraction_id).toBe(extraction.id);
    expect(extraction).toMatchObject({
      version: 1,
      kind: "single",
      extractor_profile: "env-default",
      model: "test-model",
      prompt_version: "albaran-v1",
      tokens_in: 1000,
      estimated_cost: "0.008000",
      overall_confidence: 0.93,
    });
    expect(extraction.reviewed_data).toEqual(extraction.data);
  });

  it("stops an illegible document before extraction", async () => {
    const store = new MemoryStore();
    const queue = new MemoryQueue();
    const extractor = new FakeExtractor();
    const analyzer = new FakeAnalyzer({
      1: {
        keyContent: { issuer: "clear", documentNumber: "unreadable", date: "unreadable", lines: "doubtful" },
        legibilityReason: "El número y la fecha están muy tenues.",
      },
    });
    const doc = await upload(store, queue, ["ALBARAN 1"]);

    await run(store, queue, { analyzer, extractor });

    const result = store.documents.get(doc.id)!;
    expect(result.status).toBe("illegible");
    expect(result.current_phase).toBe("preprocess");
    expect(result.illegible_reason).toBe("El contenido no se puede leer con fiabilidad. El número y la fecha están muy tenues.");
    expect(extractor.calls).toEqual([]);
    expect(queue.of(doc.id, "extract")).toEqual([]);
    expect((await store.listPages(doc.id))[0]).toMatchObject({ legible: false, legibility_score: 0.38 });
  });

  it("splits a merged file into child documents that are extracted on their own", async () => {
    const store = new MemoryStore();
    const queue = new MemoryQueue();
    const extractor = new FakeExtractor();
    const analyzer = new FakeAnalyzer({ 3: { documentIndex: 2 } }, [
      { documentIndex: 1, docType: "albaran", albaranSubtype: "A", confidence: 0.9, reason: "Albarán impreso" },
      { documentIndex: 2, docType: "albaran", albaranSubtype: "S", confidence: 0.8, reason: "Parte de trabajo" },
    ]);
    const parent = await upload(store, queue, ["ALBARAN 1", "ALBARAN 1 PAG 2", "PARTE 7"]);

    await run(store, queue, { analyzer, extractor });

    expect(store.documents.get(parent.id)).toMatchObject({ status: "split", page_count: 3, current_extraction_id: null });
    const children = store.children(parent.id);
    expect(children.map((child) => [child.source_page_start, child.source_page_end, child.status, child.page_count])).toEqual([
      [1, 2, "extracted", 2],
      [3, 3, "extracted", 1],
    ]);
    expect(children[0]).toMatchObject({ file_hash: parent.file_hash, storage_path: parent.storage_path });
    // Children keep the file's page numbers and share the parent's page images.
    expect(extractor.calls.sort()).toEqual([[1, 2], [3]]);
    expect((await store.listPages(children[1].id)).map((page) => [page.page_number, page.image_path])).toEqual([
      [3, pageImagePath(parent.id, 3)],
    ]);

    // The same preprocess job delivered again changes nothing.
    store.documents.set(parent.id, { ...store.documents.get(parent.id)!, status: "preprocessing" });
    await queue.enqueue({ type: "preprocess", documentId: parent.id });
    await run(store, queue, { analyzer, extractor });
    expect(store.children(parent.id)).toHaveLength(2);
    expect(store.documents.get(parent.id)!.status).toBe("split");
    expect(extractor.calls).toHaveLength(2);
  });

  it("stores where the words of each page are, for the file and for the documents split out of it", async () => {
    const store = new MemoryStore();
    const queue = new MemoryQueue();
    const seen: number[] = [];
    const wordReader: WordReader = {
      id: "fake",
      async readPages(pages) {
        seen.push(pages.length);
        return pages.map((_, index) => [{ text: `PALABRA${index + 1}`, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }]);
      },
    };
    const analyzer = new FakeAnalyzer({ 2: { blank: true }, 3: { documentIndex: 2 } }, [
      { documentIndex: 1, docType: "albaran", albaranSubtype: "A", confidence: 0.9, reason: "Albarán impreso" },
      { documentIndex: 2, docType: "albaran", albaranSubtype: "A", confidence: 0.9, reason: "Otro albarán" },
    ]);
    const parent = await upload(store, queue, ["ALBARAN 1", "", "ALBARAN 2"]);

    await run(store, queue, { analyzer, wordReader });

    // Blank pages are not read.
    expect(seen).toEqual([2]);
    const wordsOf = async (documentId: string) => (await store.listPages(documentId)).map((page) => [page.page_number, page.words]);
    const first = [{ text: "PALABRA1", x: 0.1, y: 0.2, w: 0.3, h: 0.05 }];
    const second = [{ text: "PALABRA2", x: 0.1, y: 0.2, w: 0.3, h: 0.05 }];
    expect(await wordsOf(parent.id)).toEqual([
      [1, first],
      [2, null],
      [3, second],
    ]);
    const children = store.children(parent.id);
    expect(await wordsOf(children[1].id)).toEqual([[3, second]]);
  });

  it("carries on without word positions when reading them fails", async () => {
    const store = new MemoryStore();
    const queue = new MemoryQueue();
    const wordReader: WordReader = {
      id: "broken",
      async readPages() {
        throw new Error("engine crashed");
      },
    };
    const doc = await upload(store, queue, ["ALBARAN 1"]);

    const summary = await run(store, queue, { wordReader });

    expect(summary).toMatchObject({ succeeded: 2, failed: 0, retried: 0 });
    expect(store.documents.get(doc.id)!.status).toBe("extracted");
    expect((await store.listPages(doc.id))[0].words).toBeNull();
  });

  describe("with two extractors (consensus)", () => {
    /** Settings with a second extractor and consensus turned on. The first one is the server's default. */
    function consensusStore(): MemoryStore {
      const store = new MemoryStore();
      store.settings = {
        ...store.settings,
        extraction: { ...store.settings.extraction, consensusEnabled: true, secondaryExtractor: "second" },
        extractors: [
          {
            id: "second",
            label: "Second",
            kind: "llm",
            enabled: true,
            dataResidency: "eu",
            llm: { provider: "gemini", model: "second-model", apiKeyEnv: "TEST_API_KEY", timeoutMs: 1000 },
            pricing: { currency: "USD" },
          },
        ],
      };
      return store;
    }
    const secondResult = (data = albaran({ totalAmount: field("387.71", "TOTAL: EUR 387,71") })) => {
      const base = extractionResult({ data });
      return { ...base, meta: { ...base.meta, extractorProfile: "second", provider: "gemini" as const, model: "second-model", dataResidency: "eu" as const, estimatedCost: "0.002000" } };
    };

    it("runs both, keeps each result and shows the merged one", async () => {
      const store = consensusStore();
      const queue = new MemoryQueue();
      const first = new FakeExtractor();
      const second = new FakeExtractor([secondResult(albaran({ albaranNumber: field("500128"), totalAmount: field("387.71", "TOTAL: EUR 387,71") }))]);
      const doc = await upload(store, queue, ["ALBARAN 1"]);

      await run(store, queue, { extractors: { "env-default": first, second } });

      expect(first.calls).toHaveLength(1);
      expect(second.calls).toHaveLength(1);
      expect(store.extractions.map((row) => [row.version, row.kind, row.extractor_profile])).toEqual(
        expect.arrayContaining([
          [3, "consensus", "env-default+second"],
        ]),
      );
      expect(store.extractions.filter((row) => row.kind === "single").map((row) => row.extractor_profile).sort()).toEqual(["env-default", "second"]);

      const merged = store.extractions.find((row) => row.kind === "consensus")!;
      const singles = store.extractions.filter((row) => row.kind === "single");
      expect(merged).toMatchObject({
        model: "test-model + second-model",
        extractor_kind: "consensus",
        // As restricted as the more restricted of the two.
        data_residency: "non_eu",
        tokens_in: 2000,
        estimated_cost: "0.010000",
        cost_currency: "USD",
      });
      expect([...(merged.source_extraction_ids ?? [])].sort()).toEqual(singles.map((row) => row.id).sort());
      expect((merged.consensus as { differences: object }).differences).toEqual({ albaranNumber: { primary: "500123", secondary: "500128" } });
      expect((merged.validation_results as { code: string; path: string }[]).map((issue) => [issue.code, issue.path])).toContainEqual(["consensus_mismatch", "albaranNumber"]);

      // The document shows the merged version, with the first extractor's value.
      expect(store.documents.get(doc.id)).toMatchObject({ status: "extracted", current_extraction_id: merged.id, document_number: "500123" });
    });

    it("does not pay again for the extractor that already answered when the other one is retried", async () => {
      const store = consensusStore();
      const queue = new MemoryQueue();
      const first = new FakeExtractor();
      const second = new FakeExtractor([new ExtractionError("rate_limited", "Too many requests", true), secondResult()]);
      const doc = await upload(store, queue, ["ALBARAN 1"]);

      const summary = await run(store, queue, { extractors: { "env-default": first, second } });

      expect(summary).toMatchObject({ retried: 1, failed: 0 });
      expect(first.calls).toHaveLength(1);
      expect(second.calls).toHaveLength(2);
      expect(store.extractions.map((row) => row.kind).sort()).toEqual(["consensus", "single", "single"]);
      expect(store.documents.get(doc.id)!.status).toBe("extracted");
    });

    it("carries on with one extractor when the other cannot answer, and says so", async () => {
      const store = consensusStore();
      const queue = new MemoryQueue();
      const second = new FakeExtractor([new ExtractionError("refusal", "The model declined", false)]);
      const doc = await upload(store, queue, ["ALBARAN 1"]);

      const summary = await run(store, queue, { extractors: { second } });

      expect(summary).toMatchObject({ failed: 0 });
      expect(store.extractions).toHaveLength(1);
      const [only] = store.extractions;
      expect(only).toMatchObject({ kind: "single", extractor_profile: "env-default" });
      expect(only.validation_results).toContainEqual({ code: "consensus_unavailable", severity: "info", path: "" });
      expect(store.documents.get(doc.id)).toMatchObject({ status: "extracted", current_extraction_id: only.id });
      expect(store.events).toContainEqual(
        expect.objectContaining({ action: "extraction.consensus_unavailable", details: { extractorProfile: "second", code: "model_refusal" } }),
      );
    });

    it("fails the document when neither extractor answers", async () => {
      const store = consensusStore();
      const queue = new MemoryQueue();
      const refusal = () => new FakeExtractor([new ExtractionError("refusal", "The model declined", false)]);
      const doc = await upload(store, queue, ["ALBARAN 1"]);

      await run(store, queue, { extractors: { "env-default": refusal(), second: refusal() } });

      expect(store.documents.get(doc.id)).toMatchObject({ status: "failed", error_message: "model_refusal" });
      expect(store.extractions).toHaveLength(0);
    });

    it("runs a single extractor when the job names one", async () => {
      const store = consensusStore();
      const queue = new MemoryQueue();
      const first = new FakeExtractor();
      const second = new FakeExtractor([secondResult()]);
      const doc = await upload(store, queue, ["ALBARAN 1"]);
      await run(store, queue, { extractors: { "env-default": first, second } });

      // A reviewer asks for a new extraction with the second extractor only.
      store.documents.set(doc.id, { ...store.documents.get(doc.id)!, status: "queued" });
      // Some time later: the earlier versions are older than the new job.
      for (const row of store.extractions) row.created_at = new Date(Date.now() - 60_000).toISOString();
      await queue.enqueue({ type: "extract", documentId: doc.id, payload: { extractorProfile: "second" } });
      await run(store, queue, { extractors: { "env-default": first, second } });

      expect(first.calls).toHaveLength(1);
      expect(second.calls).toHaveLength(2);
      const latest = store.extractions.at(-1)!;
      expect(latest).toMatchObject({ kind: "single", extractor_profile: "second", version: 4 });
      expect(store.documents.get(doc.id)!.current_extraction_id).toBe(latest.id);
    });
  });

  it("retries a temporary failure and records what the failed call cost", async () => {
    const store = new MemoryStore();
    const queue = new MemoryQueue();
    const rateLimited = new ExtractionError("rate_limited", "slow down", true, { tokensIn: 500, tokensOut: 0, estimatedCost: "0.002000" });
    const extractor = new FakeExtractor([rateLimited, extractionResult()]);
    const doc = await upload(store, queue, ["ALBARAN 1"]);

    const summary = await run(store, queue, { extractor });

    expect(summary).toEqual({ succeeded: 2, retried: 1, failed: 0 });
    expect(store.documents.get(doc.id)!.status).toBe("extracted");
    expect(queue.of(doc.id, "extract")[0]).toMatchObject({ attempts: 2, status: "succeeded" });
    expect(queue.delays).toHaveLength(1);
    expect(store.events.find((event) => event.action === "extraction.failed")?.details).toMatchObject({
      code: "rate_limited",
      tokensIn: 500,
      estimatedCost: "0.002000",
    });
  });

  it("fails one document without stopping the others", async () => {
    const store = new MemoryStore();
    const queue = new MemoryQueue();
    const refused = await upload(store, queue, ["ALBARAN 1"]);
    const fine = await upload(store, queue, ["ALBARAN 2"]);
    const extractor = new FakeExtractor([new ExtractionError("refusal", "declined", false), extractionResult()]);

    const summary = await run(store, queue, { extractor });

    expect(summary.failed).toBe(1);
    const statuses = [store.documents.get(refused.id)!, store.documents.get(fine.id)!].map((doc) => doc.status).sort();
    expect(statuses).toEqual(["extracted", "failed"]);
    const failed = [...store.documents.values()].find((doc) => doc.status === "failed")!;
    // A code, not a message: nothing from the provider or the document is stored.
    expect(failed).toMatchObject({ error_message: "model_refusal", failed_stage: "extract", current_phase: "extract" });
    expect(queue.of(failed.id, "extract")[0]).toMatchObject({ status: "dead", attempts: 1 });
  });

  it("gives up after the last attempt of a failure that keeps happening", async () => {
    const store = new MemoryStore();
    const queue = new MemoryQueue();
    const extractor = new FakeExtractor([new ExtractionError("timeout", "too slow", true)]);
    const doc = await upload(store, queue, ["ALBARAN 1"]);

    const summary = await run(store, queue, { extractor });

    expect(summary).toMatchObject({ retried: 2, failed: 1 });
    expect(extractor.calls).toHaveLength(3);
    expect(store.documents.get(doc.id)).toMatchObject({ status: "failed", error_message: "model_timeout", failed_stage: "extract" });
  });

  it("fails documents it cannot handle with a specific code", async () => {
    const store = new MemoryStore();
    const queue = new MemoryQueue();
    const factura = await upload(store, queue, ["FACTURA 1"], { requested_doc_type: "factura" });
    const tampered = await upload(store, queue, ["ALBARAN 1"], { file_hash: "0".repeat(64) });
    const garbage = store.addUpload(new TextEncoder().encode("%PDF-1.7 not really a pdf"));
    await queue.enqueue({ type: "preprocess", documentId: garbage.id });

    await run(store, queue);

    expect(store.documents.get(factura.id)).toMatchObject({
      status: "failed",
      error_message: "unsupported_doc_type",
      failed_stage: "extract",
      doc_type: "factura",
      doc_type_source: "user",
    });
    expect(store.documents.get(tampered.id)).toMatchObject({ status: "failed", error_message: "file_changed", failed_stage: "preprocess" });
    expect(store.documents.get(garbage.id)).toMatchObject({ status: "failed", error_message: "render_unreadable", failed_stage: "preprocess" });
  });

  it("does not pay twice when an extraction was already saved for the job", async () => {
    const store = new MemoryStore();
    const queue = new MemoryQueue();
    const extractor = new FakeExtractor();
    const doc = await upload(store, queue, ["ALBARAN 1"]);
    await run(store, queue, { extractor });

    // The worker died after saving the extraction but before the status changed.
    store.documents.set(doc.id, { ...store.documents.get(doc.id)!, status: "extracting", current_extraction_id: null });
    await queue.enqueue({ type: "extract", documentId: doc.id });
    queue.of(doc.id, "extract").at(-1)!.createdAt = store.extractions[0].created_at;

    await run(store, queue, { extractor });

    expect(extractor.calls).toHaveLength(1);
    expect(store.extractions).toHaveLength(1);
    expect(store.documents.get(doc.id)).toMatchObject({ status: "extracted", current_extraction_id: store.extractions[0].id });
  });

  it("marks a document illegible when the extractor itself cannot read it, keeping the extraction", async () => {
    const store = new MemoryStore();
    const queue = new MemoryQueue();
    const unreadable = extractionResult({
      data: albaran({ readability: { status: "illegible", reason: "Texto perdido en el escaneo." } }),
      overallConfidence: 0,
    });
    const doc = await upload(store, queue, ["ALBARAN 1"]);

    await run(store, queue, { extractor: new FakeExtractor([unreadable]) });

    expect(store.documents.get(doc.id)).toMatchObject({
      status: "illegible",
      illegible_reason: "El contenido no se puede leer con fiabilidad. Texto perdido en el escaneo.",
    });
    expect(store.extractions).toHaveLength(1);
  });

  it("preprocesses without a model when none is configured, then fails extraction clearly", async () => {
    const store = new MemoryStore();
    const queue = new MemoryQueue();
    const analyzer = new FakeAnalyzer();
    const doc = await upload(store, queue, ["ALBARAN 1"]);

    await run(store, queue, { analyzer, env: ENV_WITHOUT_EXTRACTOR });

    expect(analyzer.analyzed).toEqual([]);
    expect(store.history(doc.id)).toEqual(["uploaded>preprocessing", "preprocessing>queued", "queued>extracting", "extracting>failed"]);
    expect(store.documents.get(doc.id)).toMatchObject({ status: "failed", error_message: "no_extractor", doc_type: null });
  });

  it("survives a job type nobody handles", async () => {
    const store = new MemoryStore();
    const queue = new MemoryQueue();
    const doc = await upload(store, queue, ["ALBARAN 1"]);
    queue.jobs.push({ ...queue.jobs[0], id: "unknown-job", type: "enrich", documentId: null });

    const summary = await runWorker({
      store,
      queue,
      stages: PIPELINE_STAGES,
      env: ENV,
      logger: silentLogger,
      workerId: "worker-test",
      stopWhenIdle: true,
      sleep: tick,
      dependencies: { createExtractor: () => new FakeExtractor(), createPageAnalyzer: () => new FakeAnalyzer(), createWordReader: () => null, readApiKey: () => "k" },
    });

    // The worker only claims the types it has stages for, so the unknown job is left alone.
    expect(queue.jobs.find((job) => job.id === "unknown-job")!.status).toBe("pending");
    expect(summary.failed).toBe(0);
    expect(store.documents.get(doc.id)!.status).toBe("extracted");
  });
});
