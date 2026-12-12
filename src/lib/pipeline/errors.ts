/**
 * Why a document failed, as a code. Codes are what gets stored in
 * `documents.error_message` (never document content, never a raw provider
 * message) and are shown in Spanish through `es.documentError`.
 */
import { ExtractorPolicyError } from "@/lib/config/extractors";
import { ExtractionError } from "@/lib/extraction/types";
import { RenderError } from "@/lib/preprocess/render";

export const DOCUMENT_ERROR_CODES = [
  // The file itself
  "file_missing",
  "file_changed",
  "render_unknown_type",
  "render_unsupported_type",
  "render_too_many_pages",
  "render_unreadable",
  "no_pages",
  // Configuration
  "no_extractor",
  "extractor_not_found",
  "extractor_disabled",
  "extractor_residency_not_allowed",
  "extractor_missing_api_key",
  "unsupported_doc_type",
  // The model
  "model_configuration",
  "model_unsupported_input",
  "model_rate_limited",
  "model_timeout",
  "model_provider_error",
  "model_refusal",
  "model_truncated",
  "model_invalid_output",
  // The pipeline
  "worker_lost",
  "unexpected",
] as const;
export type DocumentErrorCode = (typeof DOCUMENT_ERROR_CODES)[number];

/**
 * A stage failure. `retryable` tells the worker whether running the job again
 * later can help. `message` is technical detail for `jobs.last_error`; like
 * the code, it must never contain document content.
 */
export class StageError extends Error {
  constructor(
    readonly code: DocumentErrorCode,
    message: string,
    readonly retryable: boolean,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "StageError";
  }
}

/** Classifies anything a stage can throw. Unknown errors are retried: they are usually transient I/O. */
export function toStageError(error: unknown): StageError {
  if (error instanceof StageError) return error;
  if (error instanceof ExtractionError) {
    return new StageError(`model_${error.code}`, error.message, error.retryable, { cause: error });
  }
  if (error instanceof RenderError) {
    return new StageError(`render_${error.code}`, error.message, false, { cause: error });
  }
  if (error instanceof ExtractorPolicyError) {
    return new StageError(`extractor_${error.code}`, error.message, false, { cause: error });
  }
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return new StageError("unexpected", message, true, { cause: error });
}
