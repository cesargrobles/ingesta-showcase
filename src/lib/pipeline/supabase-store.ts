/**
 * PipelineStore on Supabase: Postgres through the service-role client and the
 * private `originals` and `pages` buckets. Server only (worker, scripts,
 * server actions that have already checked the user).
 */
import { loadSettings, loadCompanyEntities } from "@/lib/config/settings-store";
import type { AppSettings } from "@/lib/config/settings";
import type { DocumentStatus } from "@/lib/domain/document";
import { assertTransition, phaseForStatus } from "@/lib/domain/status";
import { silentLogger, type Logger } from "@/lib/log";
import type { ValidationIssue } from "@/lib/extraction/issues";
import type { Json } from "@/lib/supabase/database.types";
import type { ServiceClient } from "@/lib/supabase/service";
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
} from "./store";

export const ORIGINALS_BUCKET = "originals";
export const PAGES_BUCKET = "pages";

const UNIQUE_VIOLATION = "23505";
/** Two workers numbering an extraction at once is rare; a few tries are plenty. */
const VERSION_RETRIES = 3;

export class SupabasePipelineStore implements PipelineStore {
  constructor(
    private readonly db: ServiceClient,
    private readonly logger: Logger = silentLogger,
  ) {}

  async getDocument(id: string): Promise<DocumentRow | null> {
    const { data, error } = await this.db.from("documents").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`Could not load document ${id}: ${error.message}`);
    return data;
  }

  async getBatch(id: string): Promise<BatchRow | null> {
    const { data, error } = await this.db.from("batches").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`Could not load batch ${id}: ${error.message}`);
    return data;
  }

  async transitionDocument(input: TransitionInput): Promise<DocumentRow> {
    const from: readonly DocumentStatus[] = typeof input.from === "string" ? [input.from] : input.from;
    for (const status of from) assertTransition(status, input.to);

    const phase = phaseForStatus(input.to);
    const { data, error } = await this.db
      .from("documents")
      .update({ ...input.patch, status: input.to, ...(phase ? { current_phase: phase } : {}) })
      .eq("id", input.id)
      .in("status", [...from])
      .select("*")
      .maybeSingle();
    if (error) throw new Error(`Could not move document ${input.id} to "${input.to}": ${error.message}`);
    if (!data) throw new StatusConflictError(input.id, from, input.to);

    // The status has changed; a missing audit entry must not undo or repeat it.
    const { error: auditError } = await this.db.from("audit_log").insert({
      actor_id: input.actorId ?? null,
      action: "document.status_changed",
      entity_type: "document",
      entity_id: input.id,
      details: { from: from.length === 1 ? from[0] : [...from], to: input.to, ...(input.reason ? { reason: input.reason } : {}) },
    });
    if (auditError) this.logger.error("audit.write_failed", { documentId: input.id, to: input.to, code: auditError.code });
    return data;
  }

  async updateDocument(id: string, patch: DocumentPatch): Promise<void> {
    const { error } = await this.db.from("documents").update(patch).eq("id", id);
    if (error) throw new Error(`Could not update document ${id}: ${error.message}`);
  }

  async findChild(parentId: string, pageStart: number): Promise<DocumentRow | null> {
    const { data, error } = await this.db
      .from("documents")
      .select("*")
      .eq("parent_document_id", parentId)
      .eq("source_page_start", pageStart)
      .maybeSingle();
    if (error) throw new Error(`Could not look up a child of document ${parentId}: ${error.message}`);
    return data;
  }

  async createChild(input: ChildDocumentInput): Promise<DocumentRow> {
    const { parent } = input;
    const phase = phaseForStatus(input.status);
    const { data, error } = await this.db
      .from("documents")
      .insert({
        ...input.patch,
        batch_id: parent.batch_id,
        parent_document_id: parent.id,
        source_page_start: input.pageStart,
        source_page_end: input.pageEnd,
        scan_quality: parent.scan_quality,
        original_filename: parent.original_filename,
        storage_path: parent.storage_path,
        mime_type: parent.mime_type,
        size_bytes: parent.size_bytes,
        file_hash: parent.file_hash,
        requested_doc_type: parent.requested_doc_type,
        uploaded_by: parent.uploaded_by,
        status: input.status,
        ...(phase ? { current_phase: phase } : {}),
      })
      .select("*")
      .single();
    if (error) {
      // Another run of the same job created it first.
      if (error.code === UNIQUE_VIOLATION) {
        const existing = await this.findChild(parent.id, input.pageStart);
        if (existing) return existing;
      }
      throw new Error(`Could not create a child of document ${parent.id}: ${error.message}`);
    }

    const { error: auditError } = await this.db.from("audit_log").insert({
      actor_id: null,
      action: "document.created_from_split",
      entity_type: "document",
      entity_id: data.id,
      details: { parent: parent.id, pageStart: input.pageStart, pageEnd: input.pageEnd, status: input.status },
    });
    if (auditError) this.logger.error("audit.write_failed", { documentId: data.id, code: auditError.code });
    return data;
  }

  async upsertPages(pages: PageInput[]): Promise<void> {
    if (pages.length === 0) return;
    const { error } = await this.db.from("document_pages").upsert(pages, { onConflict: "document_id,page_number" });
    if (error) throw new Error(`Could not store pages: ${error.message}`);
  }

  async listPages(documentId: string): Promise<PageRow[]> {
    const { data, error } = await this.db
      .from("document_pages")
      .select("*")
      .eq("document_id", documentId)
      .order("page_number", { ascending: true });
    if (error) throw new Error(`Could not load the pages of document ${documentId}: ${error.message}`);
    return data ?? [];
  }

  async downloadOriginal(storagePath: string): Promise<Uint8Array | null> {
    const data = await this.download(ORIGINALS_BUCKET, storagePath);
    return data ? new Uint8Array(data) : null;
  }

  async uploadPageImage(imagePath: string, data: Buffer, contentType: string): Promise<void> {
    const { error } = await this.db.storage.from(PAGES_BUCKET).upload(imagePath, data, { contentType, upsert: true });
    if (error) throw new Error(`Could not store a page image: ${error.message}`);
  }

  async downloadPageImage(imagePath: string): Promise<Buffer | null> {
    return this.download(PAGES_BUCKET, imagePath);
  }

  async insertExtraction(input: ExtractionInput): Promise<ExtractionRow> {
    for (let attempt = 1; attempt <= VERSION_RETRIES; attempt += 1) {
      const { data: latest, error: latestError } = await this.db
        .from("extractions")
        .select("version")
        .eq("document_id", input.document_id)
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (latestError) throw new Error(`Could not read extraction versions: ${latestError.message}`);

      const { data, error } = await this.db
        .from("extractions")
        .insert({ ...input, version: (latest?.version ?? 0) + 1 })
        .select("*")
        .single();
      if (!error) return data;
      if (error.code !== UNIQUE_VIOLATION) throw new Error(`Could not store the extraction: ${error.message}`);
    }
    throw new Error(`Could not assign a version to the extraction of document ${input.document_id}`);
  }

  async listExtractionsSince(documentId: string, sinceIso: string): Promise<ExtractionRow[]> {
    const { data, error } = await this.db
      .from("extractions")
      .select("*")
      .eq("document_id", documentId)
      .gte("created_at", sinceIso)
      .order("version", { ascending: true });
    if (error) throw new Error(`Could not look up extractions of document ${documentId}: ${error.message}`);
    return data ?? [];
  }

  async appendExtractionIssue(extractionId: string, issue: ValidationIssue): Promise<void> {
    const { data, error } = await this.db.from("extractions").select("validation_results").eq("id", extractionId).single();
    if (error) throw new Error(`Could not load extraction ${extractionId}: ${error.message}`);
    const issues = Array.isArray(data.validation_results) ? data.validation_results : [];
    const { error: updateError } = await this.db
      .from("extractions")
      .update({ validation_results: [...issues, issue as unknown as Json] })
      .eq("id", extractionId);
    if (updateError) throw new Error(`Could not update extraction ${extractionId}: ${updateError.message}`);
  }

  async recordEvent(action: string, documentId: string, details: Record<string, string | number | boolean | null>): Promise<void> {
    const { error } = await this.db.from("audit_log").insert({
      actor_id: null,
      action,
      entity_type: "document",
      entity_id: documentId,
      details,
    });
    // An audit entry that cannot be written must not fail the job it describes.
    if (error) this.logger.error("audit.write_failed", { documentId, action, code: error.code });
  }

  loadSettings(): Promise<AppSettings> {
    return loadSettings(this.db);
  }

  async loadOwnTaxIds(): Promise<string[]> {
    const entities = await loadCompanyEntities(this.db);
    return entities.filter((entity) => entity.active).map((entity) => entity.nif);
  }

  private async download(bucket: string, path: string): Promise<Buffer | null> {
    const { data, error } = await this.db.storage.from(bucket).download(path);
    if (error) {
      // Storage reports a missing object as a 400/404 without a stable code.
      const status = (error as { status?: number; statusCode?: string }).status ?? Number((error as { statusCode?: string }).statusCode);
      if (status === 404 || status === 400 || /not.?found/i.test(error.message)) return null;
      throw new Error(`Could not download from ${bucket}: ${error.message}`);
    }
    return Buffer.from(await data.arrayBuffer());
  }
}
