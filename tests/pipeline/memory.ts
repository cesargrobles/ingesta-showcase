/**
 * In-memory PipelineStore and JobQueue for tests. They follow the same rules
 * as the real ones: status changes go through the status machine with
 * compare-and-set, pages upsert by (document, page number), a document has one
 * live job per type, and a failed job is retried until its attempts run out.
 */
import { randomUUID } from "node:crypto";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/config/settings";
import type { DocumentStatus } from "@/lib/domain/document";
import { assertTransition, phaseForStatus } from "@/lib/domain/status";
import type { EnqueueInput, EnqueueResult, FailResult, Job, JobQueue } from "@/lib/jobs/queue";
import {
  StatusConflictError,
  type BatchRow,
  type ChildDocumentInput,
  type DocumentPatch,
  type DocumentRow,
  type ExtractionInput,
  type ExtractionRow,
  type PageInput,
  type PageRow,
  type PipelineStore,
  type TransitionInput,
} from "@/lib/pipeline/store";
import { sha256Hex } from "@/lib/preprocess/image-ops";
import type { ValidationIssue } from "@/lib/extraction/issues";

export interface AuditEvent {
  action: string;
  documentId: string;
  details: Record<string, unknown>;
}

export function documentRow(overrides: Partial<DocumentRow> = {}): DocumentRow {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    batch_id: null,
    parent_document_id: null,
    source_page_start: null,
    source_page_end: null,
    rescan_of_document_id: null,
    scan_quality: "original",
    original_filename: "albaran.pdf",
    storage_path: "",
    mime_type: "application/pdf",
    size_bytes: 1,
    page_count: null,
    file_hash: "",
    doc_type: null,
    doc_subtype: null,
    doc_type_confidence: null,
    doc_type_source: null,
    requested_doc_type: null,
    status: "uploaded",
    current_phase: "upload",
    illegible_reason: null,
    error_message: null,
    failed_stage: null,
    current_extraction_id: null,
    supplier_name: null,
    supplier_nif: null,
    document_number: null,
    document_date: null,
    order_number: null,
    obra: null,
    total_amount: null,
    currency: null,
    overall_confidence: null,
    preprocess_meta: null,
    gold_set: false,
    gold_split: null,
    validated_by: null,
    validated_at: null,
    validation_override_reason: null,
    uploaded_by: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

export class MemoryStore implements PipelineStore {
  readonly documents = new Map<string, DocumentRow>();
  readonly batches = new Map<string, BatchRow>();
  readonly pages = new Map<string, PageRow>();
  readonly originals = new Map<string, Uint8Array>();
  readonly pageImages = new Map<string, Buffer>();
  readonly extractions: ExtractionRow[] = [];
  readonly events: AuditEvent[] = [];
  settings: AppSettings = { ...DEFAULT_SETTINGS, preprocess: { ...DEFAULT_SETTINGS.preprocess, renderDpi: 150 } };
  ownTaxIds = ["A11111119"];

  /** Registers an uploaded file the way `registerBatch` does. */
  addUpload(bytes: Uint8Array, overrides: Partial<DocumentRow> = {}): DocumentRow {
    const id = overrides.id ?? randomUUID();
    const row = documentRow({ id, storage_path: `${id}/file`, file_hash: sha256Hex(bytes), size_bytes: bytes.length, ...overrides });
    this.documents.set(row.id, row);
    this.originals.set(row.storage_path, bytes);
    return row;
  }

  /** Status changes of a document, oldest first, as "from>to". */
  history(documentId: string): string[] {
    return this.events
      .filter((event) => event.documentId === documentId && event.action === "document.status_changed")
      .map((event) => `${String(event.details.from)}>${String(event.details.to)}`);
  }

  children(parentId: string): DocumentRow[] {
    return [...this.documents.values()]
      .filter((row) => row.parent_document_id === parentId)
      .sort((a, b) => (a.source_page_start ?? 0) - (b.source_page_start ?? 0));
  }

  async getDocument(id: string) {
    return this.documents.get(id) ?? null;
  }

  async getBatch(id: string) {
    return this.batches.get(id) ?? null;
  }

  async transitionDocument(input: TransitionInput) {
    const from: readonly DocumentStatus[] = typeof input.from === "string" ? [input.from] : input.from;
    for (const status of from) assertTransition(status, input.to);
    const current = this.documents.get(input.id);
    if (!current || !from.includes(current.status as DocumentStatus)) throw new StatusConflictError(input.id, from, input.to);

    const phase = phaseForStatus(input.to);
    const next: DocumentRow = { ...current, ...input.patch, status: input.to, current_phase: phase ?? current.current_phase };
    this.documents.set(next.id, next);
    this.events.push({
      action: "document.status_changed",
      documentId: next.id,
      details: { from: current.status, to: input.to, ...(input.reason ? { reason: input.reason } : {}) },
    });
    return next;
  }

  async updateDocument(id: string, patch: DocumentPatch) {
    const current = this.documents.get(id);
    if (current) this.documents.set(id, { ...current, ...patch });
  }

  async findChild(parentId: string, pageStart: number) {
    return this.children(parentId).find((row) => row.source_page_start === pageStart) ?? null;
  }

  async createChild(input: ChildDocumentInput) {
    const { parent } = input;
    const row = documentRow({
      batch_id: parent.batch_id,
      parent_document_id: parent.id,
      source_page_start: input.pageStart,
      source_page_end: input.pageEnd,
      original_filename: parent.original_filename,
      storage_path: parent.storage_path,
      mime_type: parent.mime_type,
      size_bytes: parent.size_bytes,
      file_hash: parent.file_hash,
      requested_doc_type: parent.requested_doc_type,
      ...input.patch,
      status: input.status,
      current_phase: phaseForStatus(input.status) ?? "upload",
    });
    this.documents.set(row.id, row);
    this.events.push({ action: "document.created_from_split", documentId: row.id, details: { parent: parent.id } });
    return row;
  }

  async upsertPages(pages: PageInput[]) {
    for (const page of pages) {
      const key = `${page.document_id}:${page.page_number}`;
      this.pages.set(key, {
        id: this.pages.get(key)?.id ?? randomUUID(),
        created_at: new Date().toISOString(),
        words: null,
        blank: false,
        rotation_applied: 0,
        rotation_uncertain: false,
        legible: null,
        legibility_score: null,
        legibility_reason: null,
        ...page,
      } as PageRow);
    }
  }

  async listPages(documentId: string) {
    return [...this.pages.values()].filter((page) => page.document_id === documentId).sort((a, b) => a.page_number - b.page_number);
  }

  async downloadOriginal(storagePath: string) {
    return this.originals.get(storagePath) ?? null;
  }

  async uploadPageImage(imagePath: string, data: Buffer) {
    this.pageImages.set(imagePath, data);
  }

  async downloadPageImage(imagePath: string) {
    return this.pageImages.get(imagePath) ?? null;
  }

  async insertExtraction(input: ExtractionInput) {
    const version = this.extractions.filter((row) => row.document_id === input.document_id).length + 1;
    const row = {
      id: randomUUID(),
      created_at: new Date().toISOString(),
      created_by: null,
      consensus: null,
      source_extraction_ids: null,
      ...input,
      version,
    } as ExtractionRow;
    this.extractions.push(row);
    return row;
  }

  async listExtractionsSince(documentId: string, sinceIso: string) {
    return this.extractions.filter((row) => row.document_id === documentId && row.created_at >= sinceIso);
  }

  async appendExtractionIssue(extractionId: string, issue: ValidationIssue) {
    const row = this.extractions.find((candidate) => candidate.id === extractionId);
    if (!row) throw new Error(`No extraction ${extractionId}`);
    row.validation_results = [...((row.validation_results as unknown[]) ?? []), issue] as ExtractionRow["validation_results"];
  }

  async recordEvent(action: string, documentId: string, details: Record<string, string | number | boolean | null>) {
    this.events.push({ action, documentId, details });
  }

  async loadSettings() {
    return this.settings;
  }

  async loadOwnTaxIds() {
    return this.ownTaxIds;
  }
}

type QueuedJob = Job & { status: "pending" | "running" | "succeeded" | "dead"; lastError: string | null; lockedBy: string | null };

/** Retry delays are recorded but not waited for, so tests run instantly. */
export class MemoryQueue implements JobQueue {
  readonly jobs: QueuedJob[] = [];
  readonly delays: number[] = [];

  async enqueue(input: EnqueueInput): Promise<EnqueueResult> {
    const live = this.jobs.some(
      (job) => job.documentId === input.documentId && job.type === input.type && (job.status === "pending" || job.status === "running"),
    );
    if (live) return "already_queued";
    this.jobs.push({
      id: randomUUID(),
      type: input.type,
      documentId: input.documentId,
      payload: input.payload ?? {},
      attempts: 0,
      maxAttempts: input.maxAttempts ?? 3,
      // Slightly in the past, like a job row written before its worker starts.
      createdAt: new Date(Date.now() - 1000).toISOString(),
      status: "pending",
      lastError: null,
      lockedBy: null,
    });
    return "enqueued";
  }

  async claim(workerId: string, options: { limit: number; types?: readonly string[] }): Promise<Job[]> {
    const claimable = this.jobs
      .filter((job) => job.status === "pending" && job.attempts < job.maxAttempts && (!options.types || options.types.includes(job.type)))
      .slice(0, options.limit);
    for (const job of claimable) {
      job.status = "running";
      job.attempts += 1;
      job.lockedBy = workerId;
    }
    return claimable.map((job) => ({ ...job }));
  }

  private held(job: Job, workerId: string): QueuedJob | undefined {
    return this.jobs.find((candidate) => candidate.id === job.id && candidate.status === "running" && candidate.lockedBy === workerId);
  }

  async complete(job: Job, workerId: string): Promise<boolean> {
    const held = this.held(job, workerId);
    if (!held) return false;
    held.status = "succeeded";
    return true;
  }

  async fail(job: Job, workerId: string, failure: { error: string; retry: boolean; delaySeconds: number }): Promise<FailResult> {
    const held = this.held(job, workerId);
    if (!held) return "lost";
    held.lastError = failure.error;
    held.lockedBy = null;
    if (failure.retry && held.attempts < held.maxAttempts) {
      held.status = "pending";
      this.delays.push(failure.delaySeconds);
      return "retrying";
    }
    held.status = "dead";
    return "dead";
  }

  async extendLease(job: Job, workerId: string): Promise<boolean> {
    return this.held(job, workerId) !== undefined;
  }

  async reapDead(): Promise<Job[]> {
    return [];
  }

  of(documentId: string, type: string): QueuedJob[] {
    return this.jobs.filter((job) => job.documentId === documentId && job.type === type);
  }
}
