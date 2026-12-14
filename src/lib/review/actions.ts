"use server";

/**
 * What a reviewer can do to a document: correct the extracted data, validate
 * it, reopen it, extract it again, change its type, and mark it for the gold
 * set. Every action checks the session first and then writes with the
 * service-role client. Status changes go through the status machine.
 */
import { refresh } from "next/cache";
import { z } from "zod";
import { es } from "@/i18n/es";
import { ForbiddenError, getCurrentUser, requireAdmin } from "@/lib/auth/session";
import { getServerEnv } from "@/lib/config/env";
import { ExtractorPolicyError, resolveExtractor } from "@/lib/config/extractors";
import { parseConsensusReport } from "@/lib/consensus/merge";
import type { ActionResult } from "@/lib/documents/actions";
import { DOC_TYPES, GOLD_SPLITS, type DocumentStatus, type PipelineStageId } from "@/lib/domain/document";
import { retryStatusFor } from "@/lib/domain/status";
import { albaranExtractionSchema, type AlbaranExtraction } from "@/lib/extraction/schema/albaran";
import { PgJobQueue } from "@/lib/jobs/pg-queue";
import { createLogger } from "@/lib/log";
import { kickWorker } from "@/lib/pipeline/kick";
import { documentSummary } from "@/lib/pipeline/stages/extract-stage";
import { StatusConflictError, type DocumentPatch, type DocumentRow } from "@/lib/pipeline/store";
import { SupabasePipelineStore } from "@/lib/pipeline/supabase-store";
import type { Json } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient, type ServiceClient } from "@/lib/supabase/service";
import { loadRuleContext } from "./queries";
import { EditError, applyEdit, reviewEditSchema, toReviewed, type Correction, type ReviewedAlbaran } from "./reviewed";
import { buildReviewState, storedIssues, type ReviewState } from "./state";
import { blockingIssues, refusedEdit } from "./validate";

const logger = createLogger({ scope: "review" });

/** Statuses in which the extracted data can be corrected. */
const EDITABLE: readonly DocumentStatus[] = ["extracted", "in_review"];
/** Two reviewers saving the same extraction at once is rare; a few tries are plenty. */
const SAVE_RETRIES = 3;

const failed = (error: string) => ({ ok: false as const, error });

async function audit(
  db: ServiceClient,
  actorId: string,
  action: string,
  documentId: string,
  details: Record<string, string | number | boolean | null>,
): Promise<void> {
  const { error } = await db.from("audit_log").insert({ actor_id: actorId, action, entity_type: "document", entity_id: documentId, details });
  // The change itself is done; a missing audit entry is logged, not undone.
  if (error) logger.error("audit.write_failed", { documentId, action, code: error.code });
}

/** The summary columns of a document, from a working copy. */
function summaryOf(reviewed: ReviewedAlbaran, overallConfidence: number): DocumentPatch {
  return { ...documentSummary(reviewed as AlbaranExtraction, overallConfidence), doc_subtype: reviewed.subtype.value };
}

async function loadExtractionRow(db: ServiceClient, documentId: string, extractionId: string) {
  const { data, error } = await db
    .from("extractions")
    .select("id, version, doc_type, data, reviewed_data, validation_results, review_revision, consensus")
    .eq("id", extractionId)
    .eq("document_id", documentId)
    .maybeSingle();
  if (error) throw new Error(`Could not load extraction ${extractionId}: ${error.message}`);
  return data && data.doc_type === "albaran" ? data : null;
}

// ---------------------------------------------------------------------------
// Corrections
// ---------------------------------------------------------------------------

const saveSchema = z.object({
  documentId: z.uuid(),
  extractionId: z.uuid(),
  edits: z.array(reviewEditSchema).min(1).max(200),
});

/**
 * Applies a reviewer's edits to the stored working copy, records each change
 * in the audit trail and returns the new state. The first correction moves the
 * document to "in review".
 */
export async function saveReviewEdits(input: z.input<typeof saveSchema>): Promise<ActionResult<{ state: ReviewState }>> {
  const user = await getCurrentUser();
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return failed(es.review.errors.invalidValue);
  const { documentId, extractionId, edits } = parsed.data;

  const db = createServiceClient();
  const store = new SupabasePipelineStore(db, logger);
  const doc = await store.getDocument(documentId);
  if (!doc) return failed(es.review.errors.notFound);
  if (doc.current_extraction_id !== extractionId || !EDITABLE.includes(doc.status as DocumentStatus)) {
    return failed(es.review.errors.notEditable);
  }
  const rules = await loadRuleContext(db);

  for (let attempt = 1; attempt <= SAVE_RETRIES; attempt += 1) {
    const row = await loadExtractionRow(db, documentId, extractionId);
    if (!row) return failed(es.review.errors.notFound);

    const original = albaranExtractionSchema.parse(row.data);
    let reviewed = toReviewed(row.reviewed_data);
    const corrections: Correction[] = [];
    try {
      for (const edit of edits) {
        const result = applyEdit(original, reviewed, edit);
        reviewed = result.reviewed;
        if (result.correction) corrections.push(result.correction);
      }
    } catch (error) {
      if (error instanceof EditError) return failed(es.review.errors.invalidValue);
      throw error;
    }

    const { storedIssues: issues, ...state } = buildReviewState(
      original,
      storedIssues(row.validation_results),
      reviewed,
      row.review_revision,
      rules,
      parseConsensusReport(row.consensus),
    );
    if (corrections.length === 0) return { ok: true, state };
    if (refusedEdit(issues)) return failed(es.review.errors.supplierIsOwnCompany);

    if (doc.status === "extracted" && attempt === 1) {
      try {
        await store.transitionDocument({ id: doc.id, from: "extracted", to: "in_review", actorId: user.id });
      } catch (error) {
        // Someone else started the review a moment ago; that is fine as long as it is still editable.
        if (!(error instanceof StatusConflictError)) throw error;
        const current = await store.getDocument(doc.id);
        if (!current || !EDITABLE.includes(current.status as DocumentStatus)) return failed(es.review.errors.notEditable);
      }
    }

    const { data: revision, error } = await db.rpc("save_review", {
      p_extraction_id: extractionId,
      p_expected_revision: row.review_revision,
      p_reviewed_data: state.reviewed as unknown as Json,
      p_validation_results: issues as unknown as Json,
      p_summary: summaryOf(state.reviewed, state.overallConfidence) as unknown as Json,
      p_corrections: corrections.map((correction) => ({
        field_path: correction.fieldPath,
        operation: correction.operation,
        original_value: correction.previousValue ?? null,
        corrected_value: correction.newValue ?? null,
      })) as unknown as Json,
      p_actor: user.id,
    });
    if (error) {
      logger.error("review.save_failed", { documentId, code: error.code });
      return failed(es.review.errors.saveFailed);
    }
    if (revision !== null) return { ok: true, state: { ...state, revision } };
    // Someone else saved first: load their version and apply these edits on top.
  }
  return failed(es.review.errors.conflict);
}

// ---------------------------------------------------------------------------
// Validate and reopen
// ---------------------------------------------------------------------------

const validateSchema = z.object({
  documentId: z.uuid(),
  extractionId: z.uuid(),
  overrideReason: z.string().trim().max(500).optional(),
});

/** Marks the document as validated. With errors pending it needs a written reason, which is kept. */
export async function validateDocument(input: z.input<typeof validateSchema>): Promise<ActionResult> {
  const user = await getCurrentUser();
  const parsed = validateSchema.safeParse(input);
  if (!parsed.success) return failed(es.review.errors.actionFailed);
  const { documentId, extractionId } = parsed.data;
  const reason = parsed.data.overrideReason ?? "";

  const db = createServiceClient();
  const store = new SupabasePipelineStore(db, logger);
  const doc = await store.getDocument(documentId);
  if (!doc) return failed(es.review.errors.notFound);
  if (doc.current_extraction_id !== extractionId || !EDITABLE.includes(doc.status as DocumentStatus)) {
    return failed(es.review.errors.notEditable);
  }
  const row = await loadExtractionRow(db, documentId, extractionId);
  if (!row) return failed(es.review.errors.notFound);

  // Checked against what is stored now, not against what the browser last saw.
  const state = buildReviewState(
    albaranExtractionSchema.parse(row.data),
    storedIssues(row.validation_results),
    toReviewed(row.reviewed_data),
    row.review_revision,
    await loadRuleContext(db),
    parseConsensusReport(row.consensus),
  );
  const blocked = blockingIssues(state.storedIssues).length > 0;
  if (blocked && reason.length < 5) return failed(es.review.errors.reasonRequired);

  try {
    await store.transitionDocument({
      id: doc.id,
      from: EDITABLE,
      to: "validated",
      patch: {
        ...summaryOf(state.reviewed, state.overallConfidence),
        validated_by: user.id,
        validated_at: new Date().toISOString(),
        validation_override_reason: blocked ? reason : null,
      },
      actorId: user.id,
      reason: blocked ? "validated_with_errors" : undefined,
    });
  } catch (error) {
    if (error instanceof StatusConflictError) return failed(es.review.errors.notEditable);
    throw error;
  }
  refresh();
  return { ok: true };
}

/** Opens a validated document for correction again. */
export async function reopenDocument(documentId: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!z.uuid().safeParse(documentId).success) return failed(es.review.errors.actionFailed);

  const store = new SupabasePipelineStore(createServiceClient(), logger);
  try {
    await store.transitionDocument({
      id: documentId,
      from: ["validated", "exported"],
      to: "in_review",
      patch: { validated_by: null, validated_at: null, validation_override_reason: null },
      actorId: user.id,
      reason: "reopened",
    });
  } catch (error) {
    if (error instanceof StatusConflictError) return failed(es.review.errors.notEditable);
    throw error;
  }
  refresh();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Extract again
// ---------------------------------------------------------------------------

/** Null when the extractor may run; otherwise the message to show. */
async function extractorProblem(db: ServiceClient, extractor: string | null): Promise<string | null> {
  if (!extractor) return null;
  const { settings } = await loadRuleContext(db);
  try {
    resolveExtractor(extractor, settings, getServerEnv());
    return null;
  } catch (error) {
    if (error instanceof ExtractorPolicyError) return es.extractorBlocker[error.code];
    throw error;
  }
}

const reextractSchema = z.object({ documentId: z.uuid(), extractor: z.string().min(1).max(40).nullable() });

/**
 * Queues a new extraction, optionally with another extractor. The current
 * version and its corrections are kept; the new one becomes the current
 * version when it finishes.
 */
export async function reextractDocument(input: z.input<typeof reextractSchema>): Promise<ActionResult> {
  const user = await getCurrentUser();
  const parsed = reextractSchema.safeParse(input);
  if (!parsed.success) return failed(es.review.errors.actionFailed);
  const { documentId, extractor } = parsed.data;

  const db = createServiceClient();
  const problem = await extractorProblem(db, extractor);
  if (problem) return failed(problem);

  const store = new SupabasePipelineStore(db, logger);
  try {
    await store.transitionDocument({
      id: documentId,
      from: ["extracted", "in_review", "validated"],
      to: "queued",
      patch: { validated_by: null, validated_at: null, validation_override_reason: null },
      actorId: user.id,
      reason: "re-extraction",
    });
  } catch (error) {
    if (error instanceof StatusConflictError) return failed(es.review.errors.notEditable);
    throw error;
  }
  await new PgJobQueue(db).enqueue({ type: "extract", documentId, payload: { extractorProfile: extractor } });
  kickWorker();
  refresh();
  return { ok: true };
}

const forceSchema = z.object({ documentId: z.uuid(), reason: z.string().trim().min(5).max(500) });

/** Sends a document the legibility gate stopped to extraction anyway. Administrators only; the reason is logged. */
export async function forceExtraction(input: z.input<typeof forceSchema>): Promise<ActionResult> {
  let user;
  try {
    user = await requireAdmin();
  } catch (error) {
    if (error instanceof ForbiddenError) return failed(es.review.errors.forbidden);
    throw error;
  }
  const parsed = forceSchema.safeParse(input);
  if (!parsed.success) return failed(es.review.errors.reasonRequired);
  const { documentId, reason } = parsed.data;

  const db = createServiceClient();
  const store = new SupabasePipelineStore(db, logger);
  try {
    await store.transitionDocument({ id: documentId, from: "illegible", to: "queued", actorId: user.id, reason: "forced_extraction" });
  } catch (error) {
    if (error instanceof StatusConflictError) return failed(es.review.errors.notEditable);
    throw error;
  }
  await audit(db, user.id, "document.extraction_forced", documentId, { reason });
  await new PgJobQueue(db).enqueue({ type: "extract", documentId });
  kickWorker();
  refresh();
  return { ok: true };
}

const versionSchema = z.object({ documentId: z.uuid(), extractionId: z.uuid() });

/** Makes another extraction of the document the one being reviewed. */
export async function selectExtractionVersion(input: z.input<typeof versionSchema>): Promise<ActionResult> {
  const user = await getCurrentUser();
  const parsed = versionSchema.safeParse(input);
  if (!parsed.success) return failed(es.review.errors.actionFailed);
  const { documentId, extractionId } = parsed.data;

  const db = createServiceClient();
  const store = new SupabasePipelineStore(db, logger);
  const doc = await store.getDocument(documentId);
  if (!doc) return failed(es.review.errors.notFound);
  if (!EDITABLE.includes(doc.status as DocumentStatus)) return failed(es.review.errors.notEditable);
  const row = await loadExtractionRow(db, documentId, extractionId);
  if (!row) return failed(es.review.errors.notFound);

  const state = buildReviewState(
    albaranExtractionSchema.parse(row.data),
    storedIssues(row.validation_results),
    toReviewed(row.reviewed_data),
    row.review_revision,
    await loadRuleContext(db),
    parseConsensusReport(row.consensus),
  );
  await store.updateDocument(documentId, { ...summaryOf(state.reviewed, state.overallConfidence), current_extraction_id: extractionId });
  await audit(db, user.id, "document.extraction_selected", documentId, { version: row.version });
  refresh();
  return { ok: true };
}

export interface ComparedVersion {
  version: number;
  reviewed: ReviewedAlbaran;
}

/** Another extraction of the same document, to compare with the current one. */
export async function loadExtractionVersion(input: z.input<typeof versionSchema>): Promise<ActionResult<{ compared: ComparedVersion }>> {
  await getCurrentUser();
  const parsed = versionSchema.safeParse(input);
  if (!parsed.success) return failed(es.review.errors.actionFailed);

  const db = await createClient();
  const { data, error } = await db
    .from("extractions")
    .select("version, doc_type, reviewed_data")
    .eq("id", parsed.data.extractionId)
    .eq("document_id", parsed.data.documentId)
    .maybeSingle();
  if (error || !data || data.doc_type !== "albaran") return failed(es.review.errors.notFound);
  return { ok: true, compared: { version: data.version, reviewed: toReviewed(data.reviewed_data) } };
}

// ---------------------------------------------------------------------------
// Type and gold set
// ---------------------------------------------------------------------------

const typeSchema = z.object({ documentId: z.uuid(), docType: z.enum(DOC_TYPES) });

/**
 * Sets the document type by hand and extracts the document again as that
 * type. Types that cannot be extracted yet end in "Error" with that reason.
 */
export async function changeDocumentType(input: z.input<typeof typeSchema>): Promise<ActionResult> {
  const user = await getCurrentUser();
  const parsed = typeSchema.safeParse(input);
  if (!parsed.success) return failed(es.review.errors.actionFailed);
  const { documentId, docType } = parsed.data;

  const db = createServiceClient();
  const store = new SupabasePipelineStore(db, logger);
  const doc: DocumentRow | null = await store.getDocument(documentId);
  if (!doc) return failed(es.review.errors.notFound);
  if (doc.doc_type === docType) return { ok: true };

  const status = doc.status as DocumentStatus;
  const patch: DocumentPatch = {
    doc_type: docType,
    doc_type_source: "user",
    doc_type_confidence: null,
    // Kept so that preprocessing the file again does not undo the choice.
    requested_doc_type: docType,
    doc_subtype: docType === "albaran" ? doc.doc_subtype : null,
  };

  try {
    if (status === "illegible") {
      await store.updateDocument(doc.id, patch);
    } else if (status === "failed") {
      const to = retryStatusFor(doc.failed_stage as PipelineStageId | null);
      await store.transitionDocument({
        id: doc.id,
        from: "failed",
        to,
        patch: { ...patch, error_message: null, failed_stage: null },
        actorId: user.id,
        reason: "type_changed",
      });
      await new PgJobQueue(db).enqueue({ type: to === "uploaded" ? "preprocess" : "extract", documentId: doc.id });
    } else if (EDITABLE.includes(status)) {
      await store.transitionDocument({ id: doc.id, from: EDITABLE, to: "queued", patch, actorId: user.id, reason: "type_changed" });
      await new PgJobQueue(db).enqueue({ type: "extract", documentId: doc.id });
    } else {
      return failed(es.review.errors.notEditable);
    }
  } catch (error) {
    if (error instanceof StatusConflictError) return failed(es.review.errors.notEditable);
    throw error;
  }
  await audit(db, user.id, "document.type_changed", doc.id, { from: doc.doc_type, to: docType });
  if (status !== "illegible") kickWorker();
  refresh();
  return { ok: true };
}

const goldSchema = z.object({ documentId: z.uuid(), goldSet: z.boolean(), split: z.enum(GOLD_SPLITS).nullable() });

/** Adds the document to the gold set (with its split) or takes it out. */
export async function setGold(input: z.input<typeof goldSchema>): Promise<ActionResult> {
  const user = await getCurrentUser();
  const parsed = goldSchema.safeParse(input);
  if (!parsed.success) return failed(es.review.errors.actionFailed);
  const { documentId, goldSet } = parsed.data;
  const split = goldSet ? parsed.data.split : null;

  const db = createServiceClient();
  const store = new SupabasePipelineStore(db, logger);
  if (!(await store.getDocument(documentId))) return failed(es.review.errors.notFound);
  await store.updateDocument(documentId, { gold_set: goldSet, gold_split: split });
  await audit(db, user.id, "document.gold_changed", documentId, { goldSet, split });
  refresh();
  return { ok: true };
}
