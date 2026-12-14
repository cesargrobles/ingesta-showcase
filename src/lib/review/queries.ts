/**
 * Everything the review screen shows for one document. Read with the
 * signed-in user's client, so row level security applies.
 */
import "server-only";
import { z } from "zod";
import { getServerEnv } from "@/lib/config/env";
import { defaultExtractorIds, extractorBlocker, listExtractorProfiles } from "@/lib/config/extractors";
import type { AppSettings } from "@/lib/config/settings";
import { loadSettings, loadCompanyEntities } from "@/lib/config/settings-store";
import type { AlbaranSubtype, DocType, DocumentStatus, GoldSplit, PipelineStageId } from "@/lib/domain/document";
import { extraLineKey, parseConsensusReport } from "@/lib/consensus/merge";
import type { AlbaranExtraction, AlbaranLine } from "@/lib/extraction/schema/albaran";
import { officeToday } from "@/lib/format";
import { locateSources, parsePageWords, type PageWords, type SourceMap } from "@/lib/source/sources";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";
import type { SupabaseClient } from "@supabase/supabase-js";
import { reviewStateOfRow, suggestSplit, type ReviewState } from "./state";

export interface ReviewPage {
  number: number;
  widthPx: number;
  heightPx: number;
  /** Clockwise turn applied to the scan to make it upright. */
  rotationApplied: number;
  rotationUncertain: boolean;
  blank: boolean;
  legibility: number | null;
}

export interface ExtractionVersion {
  id: string;
  version: number;
  /** Model name, or the extractor profile when the extractor reports no model. */
  label: string;
  createdAt: string;
  overallConfidence: number | null;
  current: boolean;
}

export interface QueueItem {
  id: string;
  filename: string;
  pageRange: { start: number; end: number } | null;
  status: DocumentStatus;
  supplierName: string | null;
  documentNumber: string | null;
}

export interface CorrectionEntry {
  id: string;
  fieldPath: string;
  operation: "update" | "add_row" | "remove_row";
  previousValue: unknown;
  newValue: unknown;
  by: string | null;
  at: string;
}

/** How a second extractor's reading compares with the one being reviewed. */
export interface ReviewConsensus {
  primaryLabel: string;
  secondaryLabel: string;
  /** Field path → the two readings, for the values that differ. */
  differences: Record<string, { primary: unknown; secondary: unknown }>;
  /** Lines only the second extractor read, with the key each gets if the reviewer adds it. */
  extraLines: { key: string; line: AlbaranLine }[];
  compared: number;
  agreed: number;
}

export interface ReviewExtraction extends ReviewState {
  /** Null unless two extractors read the document. */
  consensus: ReviewConsensus | null;
  id: string;
  version: number;
  original: AlbaranExtraction;
  label: string;
  createdAt: string;
  cost: string | null;
  costCurrency: string | null;
}

export interface ReviewDocument {
  id: string;
  filename: string;
  status: DocumentStatus;
  docType: DocType | null;
  docSubtype: AlbaranSubtype | null;
  pageRange: { start: number; end: number } | null;
  batchId: string | null;
  batchLabel: string | null;
  illegibleReason: string | null;
  errorCode: string | null;
  failedStage: PipelineStageId | null;
  goldSet: boolean;
  goldSplit: GoldSplit | null;
  validatedAt: string | null;
  validatedBy: string | null;
  overrideReason: string | null;
}

export interface ReviewView {
  document: ReviewDocument;
  pages: ReviewPage[];
  extraction: ReviewExtraction | null;
  /** Where each field was read on the pages, for the fields whose source text could be placed. */
  sources: SourceMap;
  versions: ExtractionVersion[];
  queue: QueueItem[];
  corrections: CorrectionEntry[];
  thresholds: AppSettings["confidence"];
  extractors: { id: string; label: string }[];
  defaultExtractorId: string | null;
  /** Split proposed when the document joins the gold set, from its date. */
  suggestedSplit: GoldSplit | null;
}

/** What the validation rules need besides the document itself, read with the given client. */
export async function loadRuleContext(
  db: SupabaseClient<Database>,
): Promise<{ settings: AppSettings; ownTaxIds: string[]; today: string }> {
  const [settings, entities] = await Promise.all([loadSettings(db), loadCompanyEntities(db)]);
  return {
    settings,
    ownTaxIds: entities.filter((entity) => entity.active).map((entity) => entity.nif),
    today: officeToday(),
  };
}

const range = (start: number | null, end: number | null) => (start !== null && end !== null ? { start, end } : null);

export async function getReviewView(documentId: string): Promise<ReviewView | null> {
  if (!z.uuid().safeParse(documentId).success) return null;
  const db = await createClient();

  const { data: doc, error } = await db
    .from("documents")
    .select(
      `id, original_filename, status, doc_type, doc_subtype, source_page_start, source_page_end, batch_id, illegible_reason,
       error_message, failed_stage, gold_set, gold_split, validated_at, validation_override_reason, document_date,
       current_extraction_id,
       batch:batches!documents_batch_id_fkey (label),
       validator:profiles!documents_validated_by_fkey (full_name, email)`,
    )
    .eq("id", documentId)
    .maybeSingle();
  if (error) throw new Error(`Could not load the document: ${error.message}`);
  if (!doc) return null;

  const [pagesResult, versionsResult, queueResult, rules] = await Promise.all([
    db
      .from("document_pages")
      .select("page_number, width_px, height_px, rotation_applied, rotation_uncertain, blank, legibility_score, words")
      .eq("document_id", documentId)
      .order("page_number", { ascending: true }),
    db
      .from("extractions")
      .select("id, version, model, extractor_profile, created_at, overall_confidence")
      .eq("document_id", documentId)
      .order("version", { ascending: false }),
    doc.batch_id
      ? db
          .from("documents")
          .select("id, original_filename, source_page_start, source_page_end, status, supplier_name, document_number")
          .eq("batch_id", doc.batch_id)
          .neq("status", "split")
          .order("created_at", { ascending: true })
          .order("source_page_start", { ascending: true, nullsFirst: true })
          .order("id", { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    loadRuleContext(db),
  ]);
  if (pagesResult.error) throw new Error(`Could not load the pages: ${pagesResult.error.message}`);
  if (versionsResult.error) throw new Error(`Could not load the extractions: ${versionsResult.error.message}`);
  if (queueResult.error) throw new Error(`Could not load the batch: ${queueResult.error.message}`);

  let extraction: ReviewExtraction | null = null;
  let corrections: CorrectionEntry[] = [];
  if (doc.current_extraction_id) {
    const [{ data: row, error: extractionError }, { data: history, error: historyError }] = await Promise.all([
      db
        .from("extractions")
        .select(
          "id, version, doc_type, model, extractor_profile, created_at, data, reviewed_data, validation_results, review_revision, estimated_cost, cost_currency, consensus",
        )
        .eq("id", doc.current_extraction_id)
        .maybeSingle(),
      db
        .from("field_corrections")
        .select(
          "id, field_path, operation, original_value, corrected_value, corrected_at, author:profiles!field_corrections_corrected_by_fkey (full_name, email)",
        )
        .eq("extraction_id", doc.current_extraction_id)
        .order("corrected_at", { ascending: false })
        .limit(100),
    ]);
    if (extractionError) throw new Error(`Could not load the extraction: ${extractionError.message}`);
    if (historyError) throw new Error(`Could not load the corrections: ${historyError.message}`);

    if (row && row.doc_type === "albaran") {
      const { original, ...state } = reviewStateOfRow(row, rules);
      const report = parseConsensusReport(row.consensus);
      extraction = {
        ...state,
        consensus: report && {
          primaryLabel: report.primary.label,
          secondaryLabel: report.secondary.label,
          differences: report.differences,
          extraLines: report.extraLines.map((line, index) => ({ key: extraLineKey(index), line })),
          compared: report.compared,
          agreed: report.agreed,
        },
        id: row.id,
        version: row.version,
        original,
        label: row.model ?? row.extractor_profile,
        createdAt: row.created_at,
        cost: row.estimated_cost === null ? null : String(row.estimated_cost),
        costCurrency: row.cost_currency,
      };
    }
    corrections = (history ?? []).map((entry) => {
      const author = entry.author as { full_name: string | null; email: string } | null;
      return {
        id: entry.id,
        fieldPath: entry.field_path,
        operation: entry.operation as CorrectionEntry["operation"],
        previousValue: entry.original_value,
        newValue: entry.corrected_value,
        by: author ? author.full_name || author.email : null,
        at: entry.corrected_at,
      };
    });
  }

  const env = getServerEnv();
  const extractors = listExtractorProfiles(rules.settings, env)
    .filter((profile) => profile.kind === "llm" && extractorBlocker(profile, rules.settings, env) === null)
    .map((profile) => ({ id: profile.id, label: profile.label }));
  const defaultId = defaultExtractorIds(rules.settings, env).primary;

  const pageWords: PageWords[] = [];
  for (const page of pagesResult.data ?? []) {
    const words = parsePageWords(page.words);
    if (words) pageWords.push({ number: page.page_number, words });
  }

  const batch = doc.batch as { label: string | null } | null;
  const validator = doc.validator as { full_name: string | null; email: string } | null;
  return {
    document: {
      id: doc.id,
      filename: doc.original_filename,
      status: doc.status as DocumentStatus,
      docType: doc.doc_type as DocType | null,
      docSubtype: doc.doc_subtype as AlbaranSubtype | null,
      pageRange: range(doc.source_page_start, doc.source_page_end),
      batchId: doc.batch_id,
      batchLabel: batch?.label ?? null,
      illegibleReason: doc.illegible_reason,
      errorCode: doc.error_message,
      failedStage: doc.failed_stage as PipelineStageId | null,
      goldSet: doc.gold_set,
      goldSplit: doc.gold_split as GoldSplit | null,
      validatedAt: doc.validated_at,
      validatedBy: validator ? validator.full_name || validator.email : null,
      overrideReason: doc.validation_override_reason,
    },
    pages: (pagesResult.data ?? []).map((page) => ({
      number: page.page_number,
      widthPx: page.width_px,
      heightPx: page.height_px,
      rotationApplied: page.rotation_applied,
      rotationUncertain: page.rotation_uncertain,
      blank: page.blank,
      legibility: page.legibility_score,
    })),
    extraction,
    sources: extraction ? locateSources(extraction.reviewed, pageWords) : {},
    versions: (versionsResult.data ?? []).map((version) => ({
      id: version.id,
      version: version.version,
      label: version.model ?? version.extractor_profile,
      createdAt: version.created_at,
      overallConfidence: version.overall_confidence,
      current: version.id === doc.current_extraction_id,
    })),
    queue: (queueResult.data ?? []).map((item) => ({
      id: item.id,
      filename: item.original_filename,
      pageRange: range(item.source_page_start, item.source_page_end),
      status: item.status as DocumentStatus,
      supplierName: item.supplier_name,
      documentNumber: item.document_number,
    })),
    corrections,
    thresholds: rules.settings.confidence,
    extractors,
    defaultExtractorId: extractors.some((option) => option.id === defaultId) ? defaultId : null,
    suggestedSplit: suggestSplit(extraction?.reviewed.issueDate.value ?? doc.document_date, rules.settings.gold.testSplitFrom),
  };
}
