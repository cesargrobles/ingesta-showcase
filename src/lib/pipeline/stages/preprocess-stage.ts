/**
 * Stage 0 as a job: renders the uploaded file, stores its pages upright,
 * reads where the words are on each page, classifies the file, splits it when
 * it holds several documents and applies the legibility gate. Ends with the document `queued` (and an extract job),
 * `illegible`, or `split` into children that are each queued or illegible.
 */
import { resolveExtractor } from "@/lib/config/extractors";
import type { AppSettings } from "@/lib/config/settings";
import type { DocumentStatus } from "@/lib/domain/document";
import { es } from "@/i18n/es";
import type { PageAnalyzer } from "@/lib/preprocess/analyzer";
import { FILE_TYPE_MIME } from "@/lib/preprocess/file-type";
import { sha256Hex } from "@/lib/preprocess/image-ops";
import { preprocessDocument, type DocumentPart, type PreprocessedPage } from "@/lib/preprocess/preprocess";
import type { PageWord } from "@/lib/source/locate";
import type { Json } from "@/lib/supabase/database.types";
import { StageError } from "../errors";
import { payloadString, resolveDocumentExtractor, type PipelineStage, type StageContext } from "../stage";
import type { BatchRow, DocumentPatch, DocumentRow, PageInput } from "../store";

/** Used for images that carry no resolution of their own (photos). */
const UNKNOWN_DPI = 72;

/** Page images live under the root document's id, shared by its children. */
export function pageImagePath(rootDocumentId: string, pageNumber: number): string {
  return `${rootDocumentId}/p${String(pageNumber).padStart(4, "0")}.png`;
}

function pageRow(
  documentId: string,
  rootDocumentId: string,
  page: PreprocessedPage,
  threshold: number,
  words: ReadonlyMap<number, PageWord[]>,
): PageInput {
  const { dpi } = page.image;
  return {
    document_id: documentId,
    page_number: page.pageNumber,
    image_path: pageImagePath(rootDocumentId, page.pageNumber),
    width_px: page.image.widthPx,
    height_px: page.image.heightPx,
    dpi: dpi !== null && dpi > 0 ? Math.round(dpi) : UNKNOWN_DPI,
    rotation_applied: page.rotationApplied,
    rotation_uncertain: page.rotationUncertain,
    blank: page.blank,
    legible: page.legibility === null ? null : page.legibility >= threshold,
    legibility_score: page.legibility,
    legibility_reason: page.legibilityReason,
    words: (words.get(page.pageNumber) ?? null) as Json | null,
  };
}

/**
 * The words of each page and where they are, by page number. Empty when the
 * reader is turned off or fails: pointing at the source is an extra, never a
 * reason to stop a document.
 */
async function readWords(ctx: StageContext, settings: AppSettings, documentId: string, pages: PreprocessedPage[]): Promise<Map<number, PageWord[]>> {
  const found = new Map<number, PageWord[]>();
  const reader = ctx.createWordReader(settings.preprocess.wordReader);
  const readable = pages.filter((page) => !page.blank);
  if (!reader || readable.length === 0) return found;
  try {
    const words = await reader.readPages(
      readable.map((page) => page.image),
      { signal: ctx.signal },
    );
    readable.forEach((page, index) => found.set(page.pageNumber, words[index] ?? []));
  } catch (error) {
    if (ctx.signal.aborted) throw error;
    ctx.logger.warn("preprocess.words_failed", { documentId, reader: reader.id });
  }
  return found;
}

/** Type and subtype for a document: what the user asked for wins over what the analyzer saw. */
function classification(part: DocumentPart, requested: string | null): DocumentPatch {
  if (requested) {
    return {
      doc_type: requested,
      doc_subtype: requested === "albaran" ? part.albaranSubtype : null,
      doc_type_confidence: null,
      doc_type_source: "user",
    };
  }
  return {
    doc_type: part.docType,
    doc_subtype: part.docType === "albaran" ? part.albaranSubtype : null,
    doc_type_confidence: part.classificationConfidence,
    doc_type_source: part.docType ? "auto" : null,
  };
}

/** The text shown next to "Ilegible – reescanear". */
function illegibleReason(part: DocumentPart): string | null {
  if (!part.illegible) return null;
  const pages = part.pages.length > 1 ? ` (${es.common.pages(part.illegible.pages)})` : "";
  return `${es.illegibleReason[part.illegible.code]}${pages}${part.illegible.detail ? ` ${part.illegible.detail}` : ""}`;
}

/**
 * The page analyzer to use, or null to preprocess without one (no model
 * configured, or the configured profile is not a vision model).
 */
function resolveAnalyzer(ctx: StageContext, settings: AppSettings, batch: BatchRow | null): PageAnalyzer | null {
  const profile = settings.preprocess.analyzer
    ? resolveExtractor(settings.preprocess.analyzer, settings, ctx.env, ctx.readApiKey)
    : resolveDocumentExtractor(ctx, settings, batch, null);
  if (!profile) return null;
  if (profile.kind !== "llm") {
    ctx.logger.warn("preprocess.analyzer_unavailable", { profile: profile.id, kind: profile.kind });
    return null;
  }
  return ctx.createPageAnalyzer(profile);
}

export const preprocessStage: PipelineStage = {
  type: "preprocess",
  phase: "preprocess",

  async run(job, ctx) {
    const { store, queue } = ctx;
    if (!job.documentId) return;
    const loaded = await store.getDocument(job.documentId);
    if (!loaded) return;

    const status = loaded.status as DocumentStatus;
    if (status !== "uploaded" && status !== "preprocessing") {
      // Already handled by an earlier delivery of this job.
      ctx.logger.info("preprocess.skipped", { documentId: loaded.id, status });
      return;
    }
    const doc: DocumentRow =
      status === "uploaded" ? await store.transitionDocument({ id: loaded.id, from: "uploaded", to: "preprocessing" }) : loaded;

    const bytes = await store.downloadOriginal(doc.storage_path);
    if (!bytes) throw new StageError("file_missing", `The original file of document ${doc.id} is not in storage`, false);
    if (sha256Hex(bytes) !== doc.file_hash) {
      throw new StageError("file_changed", `The stored file of document ${doc.id} does not match its registered hash`, false);
    }

    const settings = await store.loadSettings();
    const batch = doc.batch_id ? await store.getBatch(doc.batch_id) : null;
    const analyzer = resolveAnalyzer(ctx, settings, batch);
    const result = await preprocessDocument(bytes, { settings, analyzer, signal: ctx.signal, logger: ctx.logger });
    if (result.pageCount === 0) throw new StageError("no_pages", `Document ${doc.id} has no pages`, false);

    const threshold = settings.preprocess.legibilityThreshold;
    const allPages = result.parts.flatMap((part) => part.pages);
    for (const page of allPages) {
      await store.uploadPageImage(pageImagePath(doc.id, page.pageNumber), page.image.data, page.image.mediaType);
    }
    const words = await readWords(ctx, settings, doc.id, allPages);
    await store.upsertPages(allPages.map((page) => pageRow(doc.id, doc.id, page, threshold, words)));
    await store.updateDocument(doc.id, {
      page_count: result.pageCount,
      mime_type: FILE_TYPE_MIME[result.fileType],
      preprocess_meta: (result.analysis ?? null) as Json,
    });

    const extractPayload = { extractorProfile: payloadString(job, "extractorProfile") };

    if (result.parts.length === 1) {
      const [part] = result.parts;
      const to = part.illegible ? "illegible" : "queued";
      await store.transitionDocument({
        id: doc.id,
        from: "preprocessing",
        to,
        patch: { ...classification(part, doc.requested_doc_type), illegible_reason: illegibleReason(part) },
        reason: part.illegible?.code,
      });
      if (to === "queued") await queue.enqueue({ type: "extract", documentId: doc.id, payload: extractPayload });
      return;
    }

    // Several documents in one file: each becomes a child with its own status.
    for (const part of result.parts) {
      const child =
        (await store.findChild(doc.id, part.pageStart)) ??
        (await store.createChild({
          parent: doc,
          pageStart: part.pageStart,
          pageEnd: part.pageEnd,
          status: part.illegible ? "illegible" : "queued",
          patch: {
            ...classification(part, doc.requested_doc_type),
            illegible_reason: illegibleReason(part),
            page_count: part.pages.length,
          },
        }));
      await store.upsertPages(part.pages.map((page) => pageRow(child.id, doc.id, page, threshold, words)));
      if (child.status === "queued") await queue.enqueue({ type: "extract", documentId: child.id, payload: extractPayload });
    }
    await store.transitionDocument({
      id: doc.id,
      from: "preprocessing",
      to: "split",
      reason: `${result.parts.length} documents`,
    });
  },
};
