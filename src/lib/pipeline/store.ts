/**
 * Everything the pipeline stages need from the database and from file
 * storage. Stages depend on this interface only, so they can be tested with an
 * in-memory store; supabase-store.ts is the real one.
 *
 * `transitionDocument` is the single way a document's status is written.
 */
import type { AppSettings } from "@/lib/config/settings";
import type { DocumentStatus } from "@/lib/domain/document";
import type { ValidationIssue } from "@/lib/extraction/issues";
import type { Tables, TablesInsert, TablesUpdate } from "@/lib/supabase/database.types";

export type DocumentRow = Tables<"documents">;
export type BatchRow = Tables<"batches">;
export type PageRow = Tables<"document_pages">;
export type ExtractionRow = Tables<"extractions">;

/** Fields a stage may change freely. Status and phase only change through a transition. */
export type DocumentPatch = Omit<TablesUpdate<"documents">, "id" | "status" | "current_phase">;
export type PageInput = Omit<TablesInsert<"document_pages">, "id" | "created_at">;
/** The version number is assigned by the store. */
export type ExtractionInput = Omit<TablesInsert<"extractions">, "id" | "version" | "created_at">;

export interface ChildDocumentInput {
  parent: DocumentRow;
  pageStart: number;
  pageEnd: number;
  /** Where the child starts its life: waiting for extraction, or stopped by the legibility gate. */
  status: "queued" | "illegible";
  patch: DocumentPatch;
}

export interface TransitionInput {
  id: string;
  /** The status the document must currently have (any of them). */
  from: DocumentStatus | readonly DocumentStatus[];
  to: DocumentStatus;
  patch?: DocumentPatch;
  /** Null or omitted for the system. */
  actorId?: string | null;
  /** Short reason for the audit log. Never document content. */
  reason?: string;
}

/** The document was not in the expected status: someone else moved it first. */
export class StatusConflictError extends Error {
  constructor(
    readonly documentId: string,
    readonly expected: readonly DocumentStatus[],
    readonly to: DocumentStatus,
  ) {
    super(`Document ${documentId} is not in status ${expected.join(" or ")}; cannot move it to "${to}"`);
    this.name = "StatusConflictError";
  }
}

export interface PipelineStore {
  getDocument(id: string): Promise<DocumentRow | null>;
  getBatch(id: string): Promise<BatchRow | null>;
  /**
   * Compare-and-set status change, checked against the status machine and
   * written to the audit log. Throws StatusConflictError when the document is
   * not in one of the `from` statuses.
   */
  transitionDocument(input: TransitionInput): Promise<DocumentRow>;
  updateDocument(id: string, patch: DocumentPatch): Promise<void>;

  findChild(parentId: string, pageStart: number): Promise<DocumentRow | null>;
  createChild(input: ChildDocumentInput): Promise<DocumentRow>;

  /** Inserts or replaces pages by (document, page number). */
  upsertPages(pages: PageInput[]): Promise<void>;
  /** Pages of a document ordered by page number. */
  listPages(documentId: string): Promise<PageRow[]>;

  /** Null when the object does not exist. */
  downloadOriginal(storagePath: string): Promise<Uint8Array | null>;
  uploadPageImage(imagePath: string, data: Buffer, contentType: string): Promise<void>;
  downloadPageImage(imagePath: string): Promise<Buffer | null>;

  insertExtraction(input: ExtractionInput): Promise<ExtractionRow>;
  /** Extractions of a document created at or after `sinceIso`, oldest first. */
  listExtractionsSince(documentId: string, sinceIso: string): Promise<ExtractionRow[]>;
  /** Adds an issue to the stored validation results of an extraction. */
  appendExtractionIssue(extractionId: string, issue: ValidationIssue): Promise<void>;

  /** Writes an audit entry about a document. `details` holds ids and numbers only, never document content. */
  recordEvent(action: string, documentId: string, details: Record<string, string | number | boolean | null>): Promise<void>;

  loadSettings(): Promise<AppSettings>;
  /** Tax ids of Acme's active entities. */
  loadOwnTaxIds(): Promise<string[]>;
}
