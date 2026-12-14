/**
 * Extraction as a job: runs the document's extractor on its stored page
 * images, saves the result as a new extraction version and copies the summary
 * fields to the document. Ends with the document `extracted`, or `illegible`
 * when the extractor itself could not read it.
 *
 * In consensus mode two extractors read the document at the same time. Each
 * result is saved as its own version, and a third version merges them: the
 * first extractor's values, trusted more where the second agrees and marked
 * for review where it does not. If one of the two cannot answer after the
 * job's retries, the document carries on with the other alone, and says so.
 */
import Decimal from "decimal.js";
import type { ExtractorProfile } from "@/lib/config/settings";
import type { DataResidency, DocumentStatus } from "@/lib/domain/document";
import { es } from "@/i18n/es";
import { consensusIssues, mergeConsensus, type ConsensusReport } from "@/lib/consensus/merge";
import { finalizeAlbaran } from "@/lib/extraction/albaran/finalize";
import type { ValidationIssue } from "@/lib/extraction/issues";
import { albaranExtractionSchema, type AlbaranExtraction } from "@/lib/extraction/schema/albaran";
import { ExtractionError, type ImageMediaType, type PageImage } from "@/lib/extraction/types";
import type { Job } from "@/lib/jobs/queue";
import { toReviewed } from "@/lib/review/reviewed";
import type { Json } from "@/lib/supabase/database.types";
import { StageError, toStageError } from "../errors";
import { payloadString, resolveDocumentExtractor, resolveSecondaryExtractor, type PipelineStage, type StageContext } from "../stage";
import type { DocumentPatch, DocumentRow, ExtractionRow } from "../store";

/** Largest value `documents.total_amount numeric(14, 2)` can hold. */
const MAX_SUMMARY_AMOUNT = new Decimal("999999999999.99");
/** From least to most restricted: a consensus is as restricted as the more restricted of its two extractors. */
const RESIDENCY_ORDER: readonly DataResidency[] = ["local", "eu", "non_eu"];

function mediaTypeOf(imagePath: string): ImageMediaType {
  if (imagePath.endsWith(".jpg") || imagePath.endsWith(".jpeg")) return "image/jpeg";
  if (imagePath.endsWith(".webp")) return "image/webp";
  return "image/png";
}

/** Money for the summary column, as an exact decimal string with two places. */
function summaryAmount(value: string | null): string | null {
  if (value === null) return null;
  const amount = new Decimal(value).toDecimalPlaces(2);
  return amount.abs().greaterThan(MAX_SUMMARY_AMOUNT) ? null : amount.toFixed(2);
}

/** Summary columns of the document, copied from an extraction for lists, filters and duplicate checks. */
export function documentSummary(data: AlbaranExtraction, overallConfidence: number | null): DocumentPatch {
  return {
    supplier_name: data.supplierName.value,
    supplier_nif: data.supplierTaxId.value,
    document_number: data.albaranNumber.value,
    document_date: data.issueDate.value,
    order_number: data.orderNumber.value,
    obra: data.obra.value,
    // Sent as a decimal string so the amount never passes through a float.
    total_amount: summaryAmount(data.totalAmount.value) as unknown as number | null,
    currency: data.currency,
    overall_confidence: overallConfidence,
  };
}

async function loadPages(ctx: StageContext, doc: DocumentRow): Promise<PageImage[]> {
  const rows = (await ctx.store.listPages(doc.id)).filter((page) => !page.blank);
  if (rows.length === 0) throw new StageError("no_pages", `Document ${doc.id} has no pages to extract`, false);

  const pages: PageImage[] = [];
  for (const row of rows) {
    const data = await ctx.store.downloadPageImage(row.image_path);
    if (!data) throw new StageError("file_missing", `A page image of document ${doc.id} is not in storage`, false);
    pages.push({ pageNumber: row.page_number, mediaType: mediaTypeOf(row.image_path), data, widthPx: row.width_px, heightPx: row.height_px, dpi: row.dpi });
  }
  return pages;
}

/** Everything one extractor run needs besides the extractor itself. */
interface RunInput {
  ctx: StageContext;
  doc: DocumentRow;
  pages: PageImage[];
  rules: { settings: Awaited<ReturnType<StageContext["store"]["loadSettings"]>>; ownTaxIds: string[] };
}

/** Runs one extractor and saves its result as a version of its own. */
async function runExtractor(profile: ExtractorProfile, { ctx, doc, pages, rules }: RunInput): Promise<ExtractionRow> {
  const { store } = ctx;
  let result;
  try {
    result = await ctx.createExtractor(profile).extract(
      { docType: "albaran", pages },
      { settings: rules.settings, ownTaxIds: rules.ownTaxIds, today: ctx.today(), signal: ctx.signal, logger: ctx.logger },
    );
  } catch (error) {
    if (error instanceof ExtractionError && error.meta && (error.meta.tokensIn || error.meta.tokensOut)) {
      // A failed call still costs money; keep it visible.
      await store.recordEvent("extraction.failed", doc.id, {
        code: error.code,
        extractorProfile: profile.id,
        model: error.meta.model ?? null,
        tokensIn: error.meta.tokensIn ?? 0,
        tokensOut: error.meta.tokensOut ?? 0,
        estimatedCost: error.meta.estimatedCost ?? null,
        costCurrency: error.meta.costCurrency ?? null,
      });
    }
    throw error;
  }

  const { meta } = result;
  return store.insertExtraction({
    document_id: doc.id,
    kind: "single",
    extractor_profile: meta.extractorProfile,
    extractor_kind: meta.extractorKind,
    provider: meta.provider,
    model: meta.model,
    prompt_version: meta.promptVersion,
    schema_version: meta.schemaVersion,
    input_strategy: meta.inputStrategy,
    data_residency: meta.dataResidency,
    doc_type: "albaran",
    doc_subtype: result.data.subtype.value,
    raw_output: result.rawOutput as Json,
    data: result.data as unknown as Json,
    // The reviewer's working copy starts as what the extractor read.
    reviewed_data: result.data as unknown as Json,
    validation_results: result.issues as unknown as Json,
    overall_confidence: result.overallConfidence,
    tokens_in: meta.tokensIn,
    tokens_out: meta.tokensOut,
    pages_processed: meta.pagesProcessed,
    estimated_cost: meta.estimatedCost as unknown as number | null,
    cost_currency: meta.costCurrency,
    latency_ms: meta.latencyMs,
  });
}

const sum = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));

/** Merges two saved extractions into a consensus version. */
async function saveConsensus(primary: ExtractionRow, secondary: ExtractionRow, { ctx, doc, rules }: Omit<RunInput, "pages">): Promise<ExtractionRow> {
  const merged = mergeConsensus(albaranExtractionSchema.parse(primary.data), albaranExtractionSchema.parse(secondary.data));
  // The shared rules run on the merged copy too, so its issues and overall confidence follow the adjusted confidences.
  const finalized = finalizeAlbaran(merged.data, { settings: rules.settings, ownTaxIds: rules.ownTaxIds, today: ctx.today() });
  const report: ConsensusReport = {
    version: 1,
    primary: { extractionId: primary.id, label: primary.model ?? primary.extractor_profile },
    secondary: { extractionId: secondary.id, label: secondary.model ?? secondary.extractor_profile },
    ...merged.comparison,
  };
  const issues: ValidationIssue[] = [...finalized.issues, ...consensusIssues(report, toReviewed(finalized.data), new Set())];

  // One cost for the document when both are in the same currency; otherwise it stays on the two versions.
  const sameCurrency = primary.cost_currency === secondary.cost_currency;
  const cost =
    sameCurrency && (primary.estimated_cost !== null || secondary.estimated_cost !== null)
      ? new Decimal(primary.estimated_cost ?? 0).plus(secondary.estimated_cost ?? 0).toFixed(6)
      : null;
  const residencies = [primary.data_residency, secondary.data_residency] as (DataResidency | null)[];

  return ctx.store.insertExtraction({
    document_id: doc.id,
    kind: "consensus",
    source_extraction_ids: [primary.id, secondary.id],
    extractor_profile: `${primary.extractor_profile}+${secondary.extractor_profile}`,
    extractor_kind: "consensus",
    provider: null,
    model: `${report.primary.label} + ${report.secondary.label}`,
    prompt_version: primary.prompt_version,
    schema_version: primary.schema_version,
    input_strategy: primary.input_strategy,
    data_residency: residencies.includes(null) ? null : RESIDENCY_ORDER[Math.max(...residencies.map((value) => RESIDENCY_ORDER.indexOf(value!)))],
    doc_type: "albaran",
    doc_subtype: finalized.data.subtype.value,
    raw_output: null,
    data: finalized.data as unknown as Json,
    reviewed_data: finalized.data as unknown as Json,
    validation_results: issues as unknown as Json,
    consensus: report as unknown as Json,
    overall_confidence: finalized.overallConfidence,
    tokens_in: sum(primary.tokens_in, secondary.tokens_in),
    tokens_out: sum(primary.tokens_out, secondary.tokens_out),
    pages_processed: primary.pages_processed,
    estimated_cost: cost as unknown as number | null,
    cost_currency: cost === null ? null : primary.cost_currency,
    // The two ran at the same time.
    latency_ms: Math.max(primary.latency_ms ?? 0, secondary.latency_ms ?? 0),
  });
}

/**
 * The extraction the document will show: a consensus of both extractors, or
 * the only one configured. Anything a previous delivery of the same job
 * already paid for is reused.
 */
async function extract(job: Job, ctx: StageContext, doc: DocumentRow, primary: ExtractorProfile, secondary: ExtractorProfile | null, rules: RunInput["rules"]) {
  const { store } = ctx;
  const done = await store.listExtractionsSince(doc.id, job.createdAt);
  const saved = (profile: ExtractorProfile) => done.findLast((row) => row.kind === "single" && row.extractor_profile === profile.id) ?? null;

  if (!secondary) return saved(primary) ?? runExtractor(primary, { ctx, doc, pages: await loadPages(ctx, doc), rules });

  const merged = done.findLast((row) => row.kind === "consensus");
  if (merged) return merged;

  const savedPrimary = saved(primary);
  const savedSecondary = saved(secondary);
  const input: RunInput = { ctx, doc, pages: savedPrimary && savedSecondary ? [] : await loadPages(ctx, doc), rules };
  const [first, second] = await Promise.allSettled([
    savedPrimary ?? runExtractor(primary, input),
    savedSecondary ?? runExtractor(secondary, input),
  ]);
  if (first.status === "fulfilled" && second.status === "fulfilled") return saveConsensus(first.value, second.value, input);

  // One or both failed. What succeeded is saved, so a retry only repeats the failed one.
  const failed = first.status === "rejected" ? first : (second as PromiseRejectedResult);
  const failure = toStageError(failed.reason);
  const answered = first.status === "fulfilled" ? first.value : second.status === "fulfilled" ? second.value : null;
  const lastAttempt = job.attempts >= job.maxAttempts;
  if (!answered || (failure.retryable && !lastAttempt)) throw failed.reason;

  // The other extractor will not answer: go on with the one that did, and say the data was not cross-checked.
  const missing = first.status === "rejected" ? primary : secondary;
  ctx.logger.warn("extract.consensus_unavailable", { documentId: doc.id, extractor: missing.id, code: failure.code });
  await store.recordEvent("extraction.consensus_unavailable", doc.id, { extractorProfile: missing.id, code: failure.code });
  await store.appendExtractionIssue(answered.id, { code: "consensus_unavailable", severity: "info", path: "" });
  return answered;
}

export const extractStage: PipelineStage = {
  type: "extract",
  phase: "extract",

  async run(job, ctx) {
    const { store } = ctx;
    if (!job.documentId) return;
    let doc: DocumentRow | null = await store.getDocument(job.documentId);
    if (!doc) return;

    const status = doc.status as DocumentStatus;
    if (status !== "queued" && status !== "extracting") {
      ctx.logger.info("extract.skipped", { documentId: doc.id, status });
      return;
    }
    if (status === "queued") doc = await store.transitionDocument({ id: doc.id, from: "queued", to: "extracting" });

    if (doc.doc_type && doc.doc_type !== "albaran") {
      throw new StageError("unsupported_doc_type", `Documents of type "${doc.doc_type}" cannot be extracted yet`, false);
    }

    const settings = await store.loadSettings();
    const batch = doc.batch_id ? await store.getBatch(doc.batch_id) : null;
    // A job that names its extractor (a re-extraction with a chosen one) runs that one alone.
    const requested = payloadString(job, "extractorProfile");
    const primary = resolveDocumentExtractor(ctx, settings, batch, requested);
    if (!primary) throw new StageError("no_extractor", "No extractor is configured", false);
    const secondary = requested ? null : resolveSecondaryExtractor(ctx, settings, batch, primary);

    const extraction = await extract(job, ctx, doc, primary, secondary, { settings, ownTaxIds: await store.loadOwnTaxIds() });

    const data = albaranExtractionSchema.parse(extraction.data);
    const unreadable = data.readability.status === "illegible";
    await store.transitionDocument({
      id: doc.id,
      from: "extracting",
      to: unreadable ? "illegible" : "extracted",
      patch: {
        ...documentSummary(data, extraction.overall_confidence),
        current_extraction_id: extraction.id,
        doc_type: "albaran",
        doc_type_source: doc.doc_type_source ?? "auto",
        doc_subtype: data.subtype.value ?? doc.doc_subtype,
        illegible_reason: unreadable ? `${es.illegibleReason.low_legibility}${data.readability.reason ? ` ${data.readability.reason}` : ""}` : null,
        error_message: null,
        failed_stage: null,
      },
      reason: unreadable ? "extractor_reported_illegible" : undefined,
    });
  },
};
