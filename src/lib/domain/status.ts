/**
 * The document status machine. This file is the only place that says which
 * status changes are allowed; every write of `documents.status` goes through
 * `transitionDocument` in the pipeline store, which checks it here.
 *
 *   uploaded → preprocessing → queued → extracting → extracted → in_review → validated → exported
 *                    │ │                    │
 *                    │ └→ split (children carry on)      any working status → failed
 *                    └→ illegible ←─────────┘
 *
 * Phases 3 and 4 (enrich, ERP load) are listed so the machine is complete,
 * but nothing moves documents into them yet.
 */
import type { DocumentStatus, PipelineStageId } from "@/lib/domain/document";

export const STATUS_TRANSITIONS: Record<DocumentStatus, readonly DocumentStatus[]> = {
  uploaded: ["preprocessing", "failed"],
  preprocessing: ["queued", "illegible", "split", "failed"],
  // An admin can force extraction of a document the gate stopped, with a logged reason.
  illegible: ["queued"],
  // Terminal for the parent file: each child document has its own status.
  split: [],
  queued: ["extracting", "failed"],
  extracting: ["extracted", "illegible", "failed"],
  // Re-extraction (another extractor, a new prompt) goes back to the queue.
  extracted: ["in_review", "validated", "queued"],
  in_review: ["validated", "queued"],
  validated: ["in_review", "exported", "enriching", "queued"],
  exported: ["in_review", "enriching"],
  enriching: ["enriched", "failed"],
  enriched: ["loading_erp"],
  loading_erp: ["loaded", "failed"],
  loaded: [],
  // Retry: back to where the failed stage starts.
  failed: ["uploaded", "queued"],
};

export function canTransition(from: DocumentStatus, to: DocumentStatus): boolean {
  return STATUS_TRANSITIONS[from].includes(to);
}

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: DocumentStatus,
    readonly to: DocumentStatus,
  ) {
    super(`A document cannot go from "${from}" to "${to}"`);
    this.name = "InvalidTransitionError";
  }
}

export function assertTransition(from: DocumentStatus, to: DocumentStatus): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

/** Phase shown for each status. A failed document stays in the phase where it failed. */
const STATUS_PHASE: Record<Exclude<DocumentStatus, "failed">, PipelineStageId> = {
  uploaded: "upload",
  preprocessing: "preprocess",
  illegible: "preprocess",
  split: "preprocess",
  queued: "extract",
  extracting: "extract",
  extracted: "extract",
  in_review: "extract",
  validated: "extract",
  exported: "extract",
  enriching: "enrich",
  enriched: "enrich",
  loading_erp: "erp_load",
  loaded: "erp_load",
};

export function phaseForStatus(status: DocumentStatus): PipelineStageId | null {
  return status === "failed" ? null : STATUS_PHASE[status];
}

/** Statuses in which a background job is, or is about to be, working on the document. */
export const IN_PROGRESS_STATUSES: readonly DocumentStatus[] = ["uploaded", "preprocessing", "queued", "extracting"];

/** Status a failed document returns to when it is retried, by the stage that failed. */
export function retryStatusFor(failedStage: PipelineStageId | null): "uploaded" | "queued" {
  return failedStage === "extract" ? "queued" : "uploaded";
}
