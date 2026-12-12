/**
 * Extraction as a job: runs the document's extractor on its stored page
 * images, saves the result as a new extraction version and copies the summary
 * fields to the document. Ends with the document `extracted`, or `illegible`
 * when the extractor itself could not read it.
 */
import Decimal from "decimal.js";
import type { DocumentStatus } from "@/lib/domain/document";
import { es } from "@/i18n/es";
import { albaranExtractionSchema, type AlbaranExtraction } from "@/lib/extraction/schema/albaran";
import { ExtractionError, type ImageMediaType, type PageImage } from "@/lib/extraction/types";
import type { Json } from "@/lib/supabase/database.types";
import { StageError } from "../errors";
import { payloadString, resolveDocumentExtractor, type PipelineStage } from "../stage";
import type { DocumentPatch, DocumentRow, ExtractionRow } from "../store";

/** Largest value `documents.total_amount numeric(14, 2)` can hold. */
const MAX_SUMMARY_AMOUNT = new Decimal("999999999999.99");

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
    const profile = resolveDocumentExtractor(ctx, settings, batch, payloadString(job, "extractorProfile"));
    if (!profile) throw new StageError("no_extractor", "No extractor is configured", false);

    // If an earlier delivery of this job already paid for an extraction, use it.
    let extraction: ExtractionRow | null = await store.findExtractionSince(doc.id, job.createdAt);
    if (!extraction) {
      const pageRows = (await store.listPages(doc.id)).filter((page) => !page.blank);
      if (pageRows.length === 0) throw new StageError("no_pages", `Document ${doc.id} has no pages to extract`, false);

      const pages: PageImage[] = [];
      for (const row of pageRows) {
        const data = await store.downloadPageImage(row.image_path);
        if (!data) throw new StageError("file_missing", `A page image of document ${doc.id} is not in storage`, false);
        pages.push({
          pageNumber: row.page_number,
          mediaType: mediaTypeOf(row.image_path),
          data,
          widthPx: row.width_px,
          heightPx: row.height_px,
          dpi: row.dpi,
        });
      }

      let result;
      try {
        result = await ctx.createExtractor(profile).extract(
          { docType: "albaran", pages },
          { settings, ownTaxIds: await store.loadOwnTaxIds(), today: ctx.today(), signal: ctx.signal, logger: ctx.logger },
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
      extraction = await store.insertExtraction({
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
