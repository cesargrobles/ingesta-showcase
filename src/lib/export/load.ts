/**
 * Reads from the database the documents an export covers, in the shape the
 * exporters take. A document without extracted data has nothing to export and
 * is left out.
 */
import type { DocumentStatus, GoldSplit, ScanQuality } from "@/lib/domain/document";
import { albaranExtractionSchema } from "@/lib/extraction/schema/albaran";
import { toReviewed } from "@/lib/review/reviewed";
import type { ServiceClient } from "@/lib/supabase/service";
import type { ExportDocument } from "./types";

export type ExportScope =
  | { kind: "document"; documentId: string }
  /** `includeUnvalidated` adds the documents still being reviewed, exported as they are. */
  | { kind: "batch"; batchId: string; includeUnvalidated: boolean }
  /** Every validated document marked for the gold set. */
  | { kind: "gold" };

/** Statuses in which a person has confirmed the data. */
export const CONFIRMED_STATUSES: readonly DocumentStatus[] = ["validated", "exported", "enriching", "enriched", "loading_erp", "loaded"];

const COLUMNS = `
  id, original_filename, source_page_start, source_page_end, file_hash, status, doc_type, scan_quality, gold_set, gold_split,
  created_at, validated_at, overall_confidence,
  batch:batches!documents_batch_id_fkey (label),
  extraction:extractions!documents_current_extraction_fk (version, kind, model, extractor_profile, schema_version, doc_type, reviewed_data)
` as const;

interface Row {
  id: string;
  original_filename: string;
  source_page_start: number | null;
  source_page_end: number | null;
  file_hash: string;
  status: string;
  doc_type: string | null;
  scan_quality: string;
  gold_set: boolean;
  gold_split: string | null;
  created_at: string;
  validated_at: string | null;
  overall_confidence: number | null;
  batch: { label: string | null } | null;
  extraction: {
    version: number;
    kind: string;
    model: string | null;
    extractor_profile: string;
    schema_version: string;
    doc_type: string;
    reviewed_data: unknown;
  } | null;
}

function toExportDocument(row: Row): ExportDocument | null {
  const { extraction } = row;
  if (!extraction || extraction.doc_type !== "albaran") return null;
  // The working copy without the line keys the review screen adds: those are internal.
  const data = albaranExtractionSchema.parse(toReviewed(extraction.reviewed_data));
  return {
    id: row.id,
    filename: row.original_filename,
    pageRange: row.source_page_start !== null && row.source_page_end !== null ? { start: row.source_page_start, end: row.source_page_end } : null,
    fileHash: row.file_hash,
    batchLabel: row.batch?.label ?? null,
    status: row.status as DocumentStatus,
    docType: row.doc_type,
    scanQuality: row.scan_quality as ScanQuality,
    goldSet: row.gold_set,
    goldSplit: row.gold_split as GoldSplit | null,
    createdAt: row.created_at,
    validatedAt: row.validated_at,
    extraction: {
      version: extraction.version,
      kind: extraction.kind,
      label: extraction.model ?? extraction.extractor_profile,
      schemaVersion: extraction.schema_version,
      overallConfidence: row.overall_confidence,
    },
    data,
  };
}

export async function loadExportDocuments(db: ServiceClient, scope: ExportScope): Promise<ExportDocument[]> {
  let query = db.from("documents").select(COLUMNS).not("current_extraction_id", "is", null);
  if (scope.kind === "document") {
    query = query.eq("id", scope.documentId);
  } else if (scope.kind === "batch") {
    query = query.eq("batch_id", scope.batchId);
    query = scope.includeUnvalidated ? query.in("status", [...CONFIRMED_STATUSES, "extracted", "in_review"]) : query.in("status", [...CONFIRMED_STATUSES]);
  } else {
    query = query.eq("gold_set", true).in("status", [...CONFIRMED_STATUSES]);
  }

  const { data, error } = await query
    .order("created_at", { ascending: true })
    .order("source_page_start", { ascending: true, nullsFirst: true })
    .order("id", { ascending: true });
  if (error) throw new Error(`Could not load the documents to export: ${error.message}`);
  return ((data ?? []) as unknown as Row[]).map(toExportDocument).filter((document): document is ExportDocument => document !== null);
}
