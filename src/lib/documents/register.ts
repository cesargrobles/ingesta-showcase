/**
 * Registers uploaded files as a batch: one document per file, in status
 * `uploaded`, each with a preprocess job. The files must already be in the
 * `originals` bucket (the browser uploads them there through signed URLs; the
 * ingest script uploads them itself).
 *
 * Needs the service-role client, so callers must have checked the user first.
 * A file whose content already exists is still registered, and reported in
 * `duplicateOf`: duplicates by hash warn, they do not block.
 */
import { z } from "zod";
import { DOC_TYPES } from "@/lib/domain/document";
import type { JobQueue } from "@/lib/jobs/queue";
import type { ServiceClient } from "@/lib/supabase/service";

export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_FILES_PER_BATCH = 500;

const MAX_STORED_NAME_LENGTH = 120;

/** Path of an original inside its bucket. The name is reduced to safe characters; the real name is kept in the database. */
export function originalStoragePath(documentId: string, filename: string): string {
  const safe = filename
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[._]+/, "")
    .slice(-MAX_STORED_NAME_LENGTH);
  return `${documentId}/${safe || "file"}`;
}

const newFileSchema = z
  .object({
    id: z.uuid(),
    originalFilename: z.string().min(1).max(255),
    storagePath: z.string().min(1).max(400),
    mimeType: z.string().min(1).max(100),
    sizeBytes: z.number().int().positive().max(MAX_FILE_BYTES),
    /** SHA-256 of the file, hex. Checked against the stored bytes during preprocessing. */
    fileHash: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .refine((file) => file.storagePath.startsWith(`${file.id}/`), {
    path: ["storagePath"],
    message: "The storage path must be inside the document's own folder",
  });

const registerBatchSchema = z.object({
  label: z.string().trim().max(120).nullish(),
  requestedDocType: z.enum(DOC_TYPES).nullish(),
  primaryExtractor: z.string().min(1).nullish(),
  secondaryExtractor: z.string().min(1).nullish(),
  actorId: z.uuid().nullable(),
  files: z.array(newFileSchema).min(1).max(MAX_FILES_PER_BATCH),
});

export type NewFile = z.input<typeof newFileSchema>;
export type RegisterBatchInput = z.input<typeof registerBatchSchema>;

export interface RegisteredDocument {
  id: string;
  originalFilename: string;
  /** Ids of documents with the same content: earlier uploads and earlier files of this batch. */
  duplicateOf: string[];
}

export interface RegisteredBatch {
  batchId: string;
  documents: RegisteredDocument[];
}

export async function registerBatch(db: ServiceClient, queue: JobQueue, input: RegisterBatchInput): Promise<RegisteredBatch> {
  const batch = registerBatchSchema.parse(input);
  const hashes = [...new Set(batch.files.map((file) => file.fileHash))];

  // Split children share their parent's hash; only whole files count as duplicates.
  const { data: existing, error: existingError } = await db
    .from("documents")
    .select("id, file_hash")
    .in("file_hash", hashes)
    .is("parent_document_id", null);
  if (existingError) throw new Error(`Could not check for duplicates: ${existingError.message}`);
  const sameContent = new Map<string, string[]>();
  for (const row of existing ?? []) sameContent.set(row.file_hash, [...(sameContent.get(row.file_hash) ?? []), row.id]);

  const { data: batchRow, error: batchError } = await db
    .from("batches")
    .insert({
      label: batch.label || null,
      file_count: batch.files.length,
      requested_doc_type: batch.requestedDocType ?? null,
      primary_extractor: batch.primaryExtractor ?? null,
      secondary_extractor: batch.secondaryExtractor ?? null,
      created_by: batch.actorId,
    })
    .select("id")
    .single();
  if (batchError) throw new Error(`Could not create the batch: ${batchError.message}`);

  const documents: RegisteredDocument[] = batch.files.map((file) => {
    const duplicateOf = [...(sameContent.get(file.fileHash) ?? [])];
    sameContent.set(file.fileHash, [...duplicateOf, file.id]);
    return { id: file.id, originalFilename: file.originalFilename, duplicateOf };
  });

  const { error: documentsError } = await db.from("documents").insert(
    batch.files.map((file) => ({
      id: file.id,
      batch_id: batchRow.id,
      original_filename: file.originalFilename,
      storage_path: file.storagePath,
      mime_type: file.mimeType,
      size_bytes: file.sizeBytes,
      file_hash: file.fileHash,
      requested_doc_type: batch.requestedDocType ?? null,
      uploaded_by: batch.actorId,
    })),
  );
  if (documentsError) throw new Error(`Could not register the documents: ${documentsError.message}`);

  const { error: auditError } = await db.from("audit_log").insert(
    documents.map((document) => ({
      actor_id: batch.actorId,
      action: "document.uploaded",
      entity_type: "document",
      entity_id: document.id,
      details: { batch: batchRow.id, duplicates: document.duplicateOf.length },
    })),
  );
  if (auditError) throw new Error(`Documents registered but the audit entries failed: ${auditError.message}`);

  for (const document of documents) {
    await queue.enqueue({ type: "preprocess", documentId: document.id });
  }
  return { batchId: batchRow.id, documents };
}
