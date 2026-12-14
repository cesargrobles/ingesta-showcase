/**
 * LLM provider adapters live inside the LLM extractor. Each adapter declares
 * what its API accepts (capabilities); shared preprocessing fits the page
 * images to those limits before the call, so adapters stay thin.
 */
import type { LlmProviderId } from "@/lib/config/settings";
import type { JsonSchemaRules } from "@/lib/extraction/json-schema";
import type { ImageMediaType } from "@/lib/extraction/types";

export interface ProviderCapabilities {
  maxImagesPerRequest: number;
  maxImageLongEdgePx: number;
  /** Largest width × height the model looks at without downscaling. */
  maxImagePixels: number;
  /** Largest encoded image the API accepts. */
  maxImageBytes: number;
  /** Largest total of encoded images in one request, when the API caps the whole request. */
  maxRequestImageBytes?: number;
  imageMediaTypes: readonly ImageMediaType[];
  /** How the provider is asked for JSON: a schema it enforces, or only the prompt. */
  structuredOutput: "json_schema" | "prompt_only";
  /** JSON Schema subset the provider accepts. */
  jsonSchemaRules: JsonSchemaRules;
}

/** Largest encoded size each of `count` images may have so the request stays within the provider's limits. */
export function imageByteBudget(capabilities: ProviderCapabilities, count: number): number {
  const share = capabilities.maxRequestImageBytes === undefined ? Infinity : Math.floor(capabilities.maxRequestImageBytes / Math.max(1, count));
  return Math.min(capabilities.maxImageBytes, share);
}

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: ImageMediaType; data: Buffer };

export interface StructuredRequest {
  system: string;
  content: ContentPart[];
  /** Full JSON Schema of the answer; the adapter applies its own rules to it. */
  jsonSchema: Record<string, unknown>;
  maxOutputTokens: number;
  signal?: AbortSignal;
}

export type StopReason = "end" | "max_tokens" | "refusal" | "other";

export interface ProviderUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface StructuredResponse {
  /** The answer text, expected to be JSON. */
  text: string;
  /** Model that produced the answer, as reported by the provider. */
  servedModel: string;
  /** True when the provider answered with a fallback model after a refusal. */
  fallbackUsed: boolean;
  stopReason: StopReason;
  usage: ProviderUsage;
  latencyMs: number;
}

export interface LlmProvider {
  readonly id: LlmProviderId;
  readonly capabilities: ProviderCapabilities;
  generateStructured(request: StructuredRequest): Promise<StructuredResponse>;
}

export type ProviderErrorKind = "auth" | "bad_request" | "rate_limited" | "timeout" | "server" | "network";

/** A provider failure, already classified so callers never inspect SDK errors. */
export class ProviderError extends Error {
  readonly retryable: boolean;

  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    readonly status?: number,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "ProviderError";
    this.retryable = kind === "rate_limited" || kind === "timeout" || kind === "server" || kind === "network";
  }
}
