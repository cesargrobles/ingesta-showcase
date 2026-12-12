/**
 * The Extractor contract. Every way of reading a document (an LLM through a
 * provider adapter, LlamaParse, a local two-stage pipeline) implements it, so
 * the pipeline, consensus mode and the evaluation harness never care which
 * one ran.
 */
import type { AppSettings, ExtractorKind } from "@/lib/config/settings";
import type { DataResidency } from "@/lib/domain/document";
import type { Logger } from "@/lib/log";
import type { ValidationIssue } from "@/lib/extraction/issues";
import type { AlbaranExtraction } from "@/lib/extraction/schema/albaran";

export type ImageMediaType = "image/png" | "image/jpeg" | "image/webp";

/** One rendered page, as stored in the `pages` bucket and sent to extractors. */
export interface PageImage {
  /** 1-based position in the original file. */
  pageNumber: number;
  mediaType: ImageMediaType;
  data: Buffer;
  widthPx: number;
  heightPx: number;
  /** Rendering resolution, when known. */
  dpi: number | null;
}

export interface ExtractionInput {
  /** Only albaranes for now; facturas arrive with their own schema later. */
  docType: "albaran";
  pages: PageImage[];
}

export interface ExtractionContext {
  settings: AppSettings;
  /** Tax ids of Acme's own entities; never accepted as the supplier. */
  ownTaxIds: readonly string[];
  /** YYYY-MM-DD, for date checks. */
  today: string;
  signal?: AbortSignal;
  logger?: Logger;
}

/** Everything stored about how an extraction was made (one row of `extractions`). */
export interface ExtractionMeta {
  extractorProfile: string;
  extractorKind: ExtractorKind;
  provider: string | null;
  /** The model that actually answered (may differ from the configured one after a fallback). */
  model: string | null;
  promptVersion: string | null;
  schemaVersion: string;
  inputStrategy: "page_images";
  dataResidency: DataResidency;
  tokensIn: number;
  tokensOut: number;
  pagesProcessed: number;
  /** Decimal string; null when the profile has no prices. */
  estimatedCost: string | null;
  costCurrency: string | null;
  latencyMs: number;
  /** Model calls made, including the retry after an invalid answer. */
  attempts: number;
}

export interface ExtractionResult {
  /** After the shared deterministic rules (see albaran/finalize.ts). */
  data: AlbaranExtraction;
  /** The extractor's answer as received, before any rule ran. */
  rawOutput: unknown;
  issues: ValidationIssue[];
  overallConfidence: number;
  meta: ExtractionMeta;
}

export interface Extractor {
  readonly profileId: string;
  extract(input: ExtractionInput, ctx: ExtractionContext): Promise<ExtractionResult>;
}

export const EXTRACTION_ERROR_CODES = [
  "configuration",
  "unsupported_input",
  "rate_limited",
  "timeout",
  "provider_error",
  "refusal",
  "truncated",
  "invalid_output",
] as const;
export type ExtractionErrorCode = (typeof EXTRACTION_ERROR_CODES)[number];

/**
 * A failed extraction. `retryable` tells the job queue whether trying again
 * later can help. `meta` carries tokens already spent, so cost is never lost.
 */
export class ExtractionError extends Error {
  constructor(
    readonly code: ExtractionErrorCode,
    message: string,
    readonly retryable: boolean,
    readonly meta?: Partial<ExtractionMeta>,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "ExtractionError";
  }
}
