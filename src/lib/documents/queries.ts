/**
 * Read queries for the pages. They use the signed-in user's client, so row
 * level security applies; writes never happen here.
 */
import "server-only";
import Decimal from "decimal.js";
import { z } from "zod";
import { getServerEnv } from "@/lib/config/env";
import { defaultExtractorIds, extractorBlocker, listExtractorProfiles } from "@/lib/config/extractors";
import { loadSettings } from "@/lib/config/settings-store";
import type { DocumentStatus } from "@/lib/domain/document";
import { officeDayBounds, officePeriods } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import type { DocumentFilters } from "./filters";
import { STATUS_GROUPS } from "./status-groups";

export const PAGE_SIZE = 25;

/** A parent file that was split has no data of its own, so lists leave it out unless asked for. */
const HIDDEN_BY_DEFAULT: DocumentStatus = "split";

const LIST_COLUMNS = `
  id, original_filename, doc_type, doc_subtype, supplier_name, supplier_nif, document_number, total_amount, currency,
  created_at, status, current_phase, overall_confidence, page_count, parent_document_id, source_page_start,
  source_page_end, error_message, failed_stage, illegible_reason, preprocess_meta,
  current_extraction:extractions!documents_current_extraction_fk (model, estimated_cost, cost_currency)
` as const;

/** Text safe to put inside a PostgREST `ilike` pattern within an `or(...)` filter. */
function likePattern(value: string): string {
  return `%${value.replace(/[%_\\,()"*]/g, " ").trim()}%`;
}

export interface DocumentListRow {
  id: string;
  filename: string;
  docType: string | null;
  docSubtype: string | null;
  supplierName: string | null;
  supplierNif: string | null;
  documentNumber: string | null;
  totalAmount: number | null;
  currency: string | null;
  createdAt: string;
  status: DocumentStatus;
  phase: string;
  confidence: number | null;
  pageCount: number | null;
  /** Page range inside the original file, for documents split out of a merged file. */
  pageRange: { start: number; end: number } | null;
  errorCode: string | null;
  illegibleReason: string | null;
  model: string | null;
  /** Estimated cost of the current extraction plus this document's share of stage 0, as a decimal string. */
  cost: string | null;
  costCurrency: string | null;
}

type ListRecord = {
  id: string;
  original_filename: string;
  doc_type: string | null;
  doc_subtype: string | null;
  supplier_name: string | null;
  supplier_nif: string | null;
  document_number: string | null;
  total_amount: number | null;
  currency: string | null;
  created_at: string;
  status: string;
  current_phase: string;
  overall_confidence: number | null;
  page_count: number | null;
  parent_document_id: string | null;
  source_page_start: number | null;
  source_page_end: number | null;
  error_message: string | null;
  illegible_reason: string | null;
  preprocess_meta: unknown;
  current_extraction: { model: string | null; estimated_cost: number | null; cost_currency: string | null } | null;
};

function toRow(record: ListRecord): DocumentListRow {
  const analysis = record.preprocess_meta as { estimatedCost?: string | null; costCurrency?: string | null } | null;
  const extraction = record.current_extraction;
  let cost: Decimal | null = null;
  if (extraction?.estimated_cost !== null && extraction?.estimated_cost !== undefined) cost = new Decimal(extraction.estimated_cost);
  if (analysis?.estimatedCost) cost = (cost ?? new Decimal(0)).plus(analysis.estimatedCost);
  return {
    id: record.id,
    filename: record.original_filename,
    docType: record.doc_type,
    docSubtype: record.doc_subtype,
    supplierName: record.supplier_name,
    supplierNif: record.supplier_nif,
    documentNumber: record.document_number,
    totalAmount: record.total_amount,
    currency: record.currency,
    createdAt: record.created_at,
    status: record.status as DocumentStatus,
    phase: record.current_phase,
    confidence: record.overall_confidence,
    pageCount: record.page_count,
    pageRange:
      record.source_page_start !== null && record.source_page_end !== null
        ? { start: record.source_page_start, end: record.source_page_end }
        : null,
    errorCode: record.error_message,
    illegibleReason: record.illegible_reason,
    model: extraction?.model ?? null,
    cost: cost ? cost.toFixed(4) : null,
    costCurrency: extraction?.cost_currency ?? analysis?.costCurrency ?? null,
  };
}

export interface DocumentList {
  rows: DocumentListRow[];
  total: number;
  page: number;
  pageCount: number;
}

export async function listDocuments(filters: DocumentFilters): Promise<DocumentList> {
  const db = await createClient();
  let query = db.from("documents").select(LIST_COLUMNS, { count: "exact" });

  query = filters.group ? query.in("status", [...STATUS_GROUPS[filters.group]]) : query.neq("status", HIDDEN_BY_DEFAULT);
  if (filters.docType) query = query.eq("doc_type", filters.docType);
  if (filters.search) {
    const pattern = likePattern(filters.search);
    query = query.or(`original_filename.ilike.${pattern},supplier_name.ilike.${pattern},document_number.ilike.${pattern}`);
  }
  if (filters.supplier) {
    const pattern = likePattern(filters.supplier);
    query = query.or(`supplier_name.ilike.${pattern},supplier_nif.ilike.${pattern}`);
  }
  const from = filters.from ? officeDayBounds(filters.from) : null;
  const to = filters.to ? officeDayBounds(filters.to) : null;
  if (from) query = query.gte("created_at", from.start.toISOString());
  if (to) query = query.lt("created_at", to.end.toISOString());

  const offset = (filters.page - 1) * PAGE_SIZE;
  const { data, count, error } = await query
    .order("created_at", { ascending: false })
    .order("source_page_start", { ascending: true, nullsFirst: true })
    .order("id", { ascending: true })
    .range(offset, offset + PAGE_SIZE - 1);
  if (error) throw new Error(`Could not load documents: ${error.message}`);

  const total = count ?? 0;
  return {
    rows: ((data ?? []) as unknown as ListRecord[]).map(toRow),
    total,
    page: filters.page,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
  };
}

const statsSchema = z.object({
  by_status: z.record(z.string(), z.number()),
  processed_today: z.number(),
  processed_week: z.number(),
  average_confidence: z.number().nullable(),
  costs_month: z.array(z.object({ currency: z.string(), amount: z.string() })),
});

export interface DashboardStats {
  byStatus: Partial<Record<DocumentStatus, number>>;
  processedToday: number;
  processedWeek: number;
  averageConfidence: number | null;
  costsMonth: { currency: string; amount: string }[];
}

export async function getDashboardStats(): Promise<DashboardStats> {
  const db = await createClient();
  const periods = officePeriods();
  const { data, error } = await db.rpc("dashboard_stats", {
    p_today: periods.today.toISOString(),
    p_week: periods.week.toISOString(),
    p_month: periods.month.toISOString(),
  });
  if (error) throw new Error(`Could not load the dashboard figures: ${error.message}`);
  const stats = statsSchema.parse(data);
  return {
    byStatus: stats.by_status as Partial<Record<DocumentStatus, number>>,
    processedToday: stats.processed_today,
    processedWeek: stats.processed_week,
    averageConfidence: stats.average_confidence,
    costsMonth: stats.costs_month,
  };
}

export interface BatchView {
  id: string;
  label: string | null;
  createdAt: string;
  fileCount: number;
  documents: DocumentListRow[];
  /** Estimated cost of the whole batch per currency, as decimal strings. */
  costs: { currency: string; amount: string }[];
}

/** A batch with the documents it produced (files that were split are shown as their parts). Null when it does not exist. */
export async function getBatchView(batchId: string): Promise<BatchView | null> {
  if (!z.uuid().safeParse(batchId).success) return null;
  const db = await createClient();
  const { data: batch, error: batchError } = await db
    .from("batches")
    .select("id, label, created_at, file_count")
    .eq("id", batchId)
    .maybeSingle();
  if (batchError) throw new Error(`Could not load the batch: ${batchError.message}`);
  if (!batch) return null;

  const { data, error } = await db
    .from("documents")
    .select(LIST_COLUMNS)
    .eq("batch_id", batchId)
    .order("created_at", { ascending: true })
    .order("source_page_start", { ascending: true, nullsFirst: true })
    // Files registered in the same instant keep one order between requests.
    .order("id", { ascending: true });
  if (error) throw new Error(`Could not load the documents of the batch: ${error.message}`);

  const records = (data ?? []) as unknown as ListRecord[];
  const totals = new Map<string, Decimal>();
  for (const record of records) {
    const row = toRow(record);
    if (row.cost) totals.set(row.costCurrency ?? "USD", (totals.get(row.costCurrency ?? "USD") ?? new Decimal(0)).plus(row.cost));
  }
  return {
    id: batch.id,
    label: batch.label,
    createdAt: batch.created_at,
    fileCount: batch.file_count,
    // Stage 0 cost sits on the parent file, so it is counted above but the parent row itself is not listed.
    documents: records.filter((record) => record.status !== HIDDEN_BY_DEFAULT).map(toRow),
    costs: [...totals.entries()].map(([currency, amount]) => ({ currency, amount: amount.toFixed(4) })),
  };
}

export interface ExtractorOption {
  id: string;
  label: string;
}

/** Extractors that can run right now, for the upload form, and which one is the default. */
export async function listRunnableExtractors(): Promise<{ options: ExtractorOption[]; defaultId: string | null }> {
  const db = await createClient();
  const env = getServerEnv();
  const settings = await loadSettings(db);
  const options = listExtractorProfiles(settings, env)
    .filter((profile) => profile.kind === "llm" && extractorBlocker(profile, settings, env) === null)
    .map((profile) => ({ id: profile.id, label: profile.label }));
  const defaultId = defaultExtractorIds(settings, env).primary;
  return { options, defaultId: options.some((option) => option.id === defaultId) ? defaultId : null };
}
