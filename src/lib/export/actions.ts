"use server";

/**
 * Exporting from the screens. The file is built on the server, kept in the
 * private `exports` bucket with a record of who exported what, and handed to
 * the browser as a link that works for one minute.
 */
import { randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { z } from "zod";
import { es } from "@/i18n/es";
import { getCurrentUser } from "@/lib/auth/session";
import type { ActionResult } from "@/lib/documents/actions";
import { createLogger } from "@/lib/log";
import { StatusConflictError } from "@/lib/pipeline/store";
import { SupabasePipelineStore } from "@/lib/pipeline/supabase-store";
import type { Json } from "@/lib/supabase/database.types";
import { createServiceClient } from "@/lib/supabase/service";
import { loadExportDocuments, type ExportScope } from "./load";
import { EXPORTERS, EXPORT_FORMATS, GOLD_FORMAT, exportFilename, type ExportFormat } from "./registry";

const EXPORTS_BUCKET = "exports";
/** Long enough to start the download, short enough that a copied link is useless. */
const DOWNLOAD_URL_SECONDS = 60;
const logger = createLogger({ scope: "export" });

export type ExportResult = ActionResult<{ url: string; filename: string; count: number }>;

const failed = (error: string) => ({ ok: false as const, error });

async function runExport(scope: ExportScope, format: ExportFormat | typeof GOLD_FORMAT, name: (first: string) => string): Promise<ExportResult> {
  const user = await getCurrentUser();
  const db = createServiceClient();
  const documents = await loadExportDocuments(db, scope);
  if (documents.length === 0) return failed(es.export.nothing);

  const exporter = EXPORTERS[format];
  const exportedAt = new Date().toISOString();
  const bytes = exporter.build(documents, { exportedAt });
  const filename = exportFilename(name(documents[0].filename), exportedAt, exporter.extension);
  const id = randomUUID();
  const path = `${id}/${filename}`;

  const storage = db.storage.from(EXPORTS_BUCKET);
  const upload = await storage.upload(path, bytes, { contentType: exporter.contentType });
  if (upload.error) {
    logger.error("export.upload_failed", { format, documents: documents.length });
    return failed(es.export.failed);
  }

  const record = await db.from("exports").insert({
    id,
    scope: scope.kind === "gold" ? "gold_set" : scope.kind,
    document_id: scope.kind === "document" ? scope.documentId : null,
    batch_id: scope.kind === "batch" ? scope.batchId : null,
    format,
    options: (scope.kind === "batch" ? { includeUnvalidated: scope.includeUnvalidated } : {}) as Json,
    file_path: path,
    document_count: documents.length,
    created_by: user.id,
  });
  if (record.error) {
    // An export nobody can account for is not handed out.
    await storage.remove([path]);
    logger.error("export.record_failed", { format, code: record.error.code });
    return failed(es.export.failed);
  }

  // Delivering validated data is what "exported" means. The gold set is a dataset, not a delivery.
  if (scope.kind !== "gold") {
    const store = new SupabasePipelineStore(db, logger);
    for (const document of documents) {
      if (document.status !== "validated") continue;
      try {
        await store.transitionDocument({ id: document.id, from: "validated", to: "exported", actorId: user.id, reason: "exported" });
      } catch (error) {
        // Someone reopened it meanwhile; the file already holds what was validated.
        if (!(error instanceof StatusConflictError)) throw error;
      }
    }
  }

  const signed = await storage.createSignedUrl(path, DOWNLOAD_URL_SECONDS, { download: filename });
  if (signed.error || !signed.data) {
    logger.error("export.sign_failed", { format });
    return failed(es.export.failed);
  }
  refresh();
  return { ok: true, url: signed.data.signedUrl, filename, count: documents.length };
}

const documentSchema = z.object({ documentId: z.uuid(), format: z.enum(EXPORT_FORMATS) });

/** Exports one document. A document that is not validated is exported as it is and keeps its status. */
export async function exportDocument(input: z.input<typeof documentSchema>): Promise<ExportResult> {
  await getCurrentUser();
  const parsed = documentSchema.safeParse(input);
  if (!parsed.success) return failed(es.export.failed);
  return runExport({ kind: "document", documentId: parsed.data.documentId }, parsed.data.format, (filename) => filename);
}

const batchSchema = z.object({ batchId: z.uuid(), format: z.enum(EXPORT_FORMATS), includeUnvalidated: z.boolean() });

/** Exports the validated documents of a batch, and the ones still in review when asked to. */
export async function exportBatch(input: z.input<typeof batchSchema>): Promise<ExportResult> {
  await getCurrentUser();
  const parsed = batchSchema.safeParse(input);
  if (!parsed.success) return failed(es.export.failed);
  const { batchId, format, includeUnvalidated } = parsed.data;

  const { data: batch } = await createServiceClient().from("batches").select("label").eq("id", batchId).maybeSingle();
  return runExport({ kind: "batch", batchId, includeUnvalidated }, format, () => batch?.label ?? es.export.files.batch);
}

/** Exports the gold set for the evaluation harness. */
export async function exportGoldSet(): Promise<ExportResult> {
  await getCurrentUser();
  return runExport({ kind: "gold" }, GOLD_FORMAT, () => es.export.files.gold);
}
