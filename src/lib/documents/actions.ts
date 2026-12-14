"use server";

/**
 * What a signed-in user can do with documents from the browser: upload a
 * batch and retry a failed document. Every action checks the session first,
 * then writes with the service-role client.
 *
 * Files never pass through these actions: the browser sends them straight to
 * private storage with one-time signed upload URLs, and only their metadata
 * comes here.
 */
import { randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { z } from "zod";
import { es } from "@/i18n/es";
import { getCurrentUser } from "@/lib/auth/session";
import { getServerEnv } from "@/lib/config/env";
import { ExtractorPolicyError, resolveExtractor } from "@/lib/config/extractors";
import { loadSettings } from "@/lib/config/settings-store";
import { DOC_TYPES, type PipelineStageId } from "@/lib/domain/document";
import { retryStatusFor } from "@/lib/domain/status";
import { PgJobQueue } from "@/lib/jobs/pg-queue";
import { kickWorker } from "@/lib/pipeline/kick";
import { StatusConflictError } from "@/lib/pipeline/store";
import { ORIGINALS_BUCKET, SupabasePipelineStore } from "@/lib/pipeline/supabase-store";
import { FILE_TYPE_MIME } from "@/lib/preprocess/file-type";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { MAX_FILE_BYTES, MAX_FILES_PER_BATCH, originalStoragePath, registerBatch } from "./register";

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** File types the `originals` bucket accepts. */
const UPLOAD_TYPES = ["pdf", "jpeg", "png", "tiff", "heic"] as const;
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

export interface ExistingCopy {
  filename: string;
  createdAt: string;
}

/** Earlier uploads with the same content, by file hash. Duplicates warn; they do not block. */
export async function checkDuplicates(hashes: string[]): Promise<Record<string, ExistingCopy[]>> {
  await getCurrentUser();
  const valid = z.array(sha256).max(MAX_FILES_PER_BATCH).safeParse(hashes);
  if (!valid.success || valid.data.length === 0) return {};

  const db = await createClient();
  const { data, error } = await db
    .from("documents")
    .select("file_hash, original_filename, created_at")
    .in("file_hash", valid.data)
    .is("parent_document_id", null)
    .order("created_at", { ascending: true });
  if (error) return {};

  const found: Record<string, ExistingCopy[]> = {};
  for (const row of data ?? []) {
    (found[row.file_hash] ??= []).push({ filename: row.original_filename, createdAt: row.created_at });
  }
  return found;
}

const prepareSchema = z
  .array(
    z.object({
      name: z.string().min(1).max(255),
      sizeBytes: z.number().int().positive().max(MAX_FILE_BYTES),
      fileType: z.enum(UPLOAD_TYPES),
    }),
  )
  .min(1)
  .max(MAX_FILES_PER_BATCH);

export interface PreparedUpload {
  id: string;
  storagePath: string;
  /** One-time token for `uploadToSignedUrl`. Valid for a short time and for this path only. */
  token: string;
}

/** Reserves a document id and a signed upload URL for each file. */
export async function prepareUploads(files: z.input<typeof prepareSchema>): Promise<ActionResult<{ uploads: PreparedUpload[] }>> {
  await getCurrentUser();
  const parsed = prepareSchema.safeParse(files);
  if (!parsed.success) return { ok: false, error: es.upload.errors.invalidFiles };

  const storage = createServiceClient().storage.from(ORIGINALS_BUCKET);
  const uploads: PreparedUpload[] = [];
  for (const file of parsed.data) {
    const id = randomUUID();
    const storagePath = originalStoragePath(id, file.name);
    const { data, error } = await storage.createSignedUploadUrl(storagePath);
    if (error || !data) return { ok: false, error: es.upload.errors.storage };
    uploads.push({ id, storagePath, token: data.token });
  }
  return { ok: true, uploads };
}

const registerSchema = z.object({
  label: z.string().trim().max(120).optional(),
  docType: z.enum(DOC_TYPES).nullable(),
  extractor: z.string().min(1).nullable(),
  files: z
    .array(
      z.object({
        id: z.uuid(),
        name: z.string().min(1).max(255),
        storagePath: z.string().min(1).max(400),
        sizeBytes: z.number().int().positive().max(MAX_FILE_BYTES),
        fileHash: sha256,
        fileType: z.enum(UPLOAD_TYPES),
      }),
    )
    .min(1)
    .max(MAX_FILES_PER_BATCH),
});

/** Registers the uploaded files as a batch and queues them for extraction. */
export async function registerUploads(input: z.input<typeof registerSchema>): Promise<ActionResult<{ batchId: string }>> {
  const user = await getCurrentUser();
  const parsed = registerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: es.upload.errors.invalidFiles };
  const batch = parsed.data;

  const db = createServiceClient();
  if (batch.extractor) {
    try {
      resolveExtractor(batch.extractor, await loadSettings(db), getServerEnv());
    } catch (error) {
      if (error instanceof ExtractorPolicyError) return { ok: false, error: es.extractorBlocker[error.code] };
      throw error;
    }
  }

  try {
    const registered = await registerBatch(db, new PgJobQueue(db), {
      label: batch.label || null,
      requestedDocType: batch.docType,
      primaryExtractor: batch.extractor,
      actorId: user.id,
      files: batch.files.map((file) => ({
        id: file.id,
        originalFilename: file.name,
        storagePath: file.storagePath,
        mimeType: FILE_TYPE_MIME[file.fileType],
        sizeBytes: file.sizeBytes,
        fileHash: file.fileHash,
      })),
    });
    kickWorker();
    return { ok: true, batchId: registered.batchId };
  } catch {
    return { ok: false, error: es.upload.errors.register };
  }
}

/** Sends a failed document back to the stage where it failed. */
export async function retryDocument(documentId: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!z.uuid().safeParse(documentId).success) return { ok: false, error: es.documents.retryFailed };

  const db = createServiceClient();
  const store = new SupabasePipelineStore(db);
  const doc = await store.getDocument(documentId);
  if (!doc || doc.status !== "failed") return { ok: false, error: es.documents.retryNotNeeded };

  const to = retryStatusFor(doc.failed_stage as PipelineStageId | null);
  try {
    await store.transitionDocument({
      id: doc.id,
      from: "failed",
      to,
      patch: { error_message: null, failed_stage: null },
      actorId: user.id,
      reason: "retry",
    });
  } catch (error) {
    if (error instanceof StatusConflictError) return { ok: false, error: es.documents.retryNotNeeded };
    return { ok: false, error: es.documents.retryFailed };
  }
  await new PgJobQueue(db).enqueue({ type: to === "uploaded" ? "preprocess" : "extract", documentId: doc.id });
  kickWorker();
  refresh();
  return { ok: true };
}
