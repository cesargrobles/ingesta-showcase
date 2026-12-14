/**
 * Google Gemini adapter, over the Interactions API with plain HTTP.
 *
 * - Structured output through `response_format` with a JSON Schema, which the
 *   API enforces. It ignores lengths and patterns, so those are dropped here
 *   and enforced afterwards by the Zod schema.
 * - `store: false`: the request is answered and not kept as a stored
 *   interaction on the provider's side.
 * - Reasoning through `generation_config.thinking_level` when the profile
 *   sets an effort. Thinking tokens are billed as output, so they are counted
 *   as output tokens.
 * - Page images go inline (base64). The API caps the whole request, which the
 *   capabilities declare so images are fitted before the call.
 * - Rate limits, timeouts and server errors are retried a couple of times
 *   here, with backoff; anything else is reported at once.
 *
 * The model name comes from the extractor profile; nothing here names one.
 */
import type { LlmEndpoint, ReasoningEffort } from "@/lib/config/settings";
import { sanitizeJsonSchema, type JsonSchemaRules } from "@/lib/extraction/json-schema";
import {
  ProviderError,
  type LlmProvider,
  type ProviderCapabilities,
  type StopReason,
  type StructuredRequest,
  type StructuredResponse,
} from "./provider";

const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
/** Version of the Interactions API these request and response shapes belong to. */
const API_REVISION = "2026-05-20";

const GEMINI_SCHEMA_RULES: JsonSchemaRules = {
  dropKeywords: ["minLength", "maxLength", "pattern", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "uniqueItems"],
  allowedFormats: ["date-time", "date", "time"],
  closeObjects: true,
};

const DEFAULT_CAPABILITIES: ProviderCapabilities = {
  maxImagesPerRequest: 100,
  maxImageLongEdgePx: 3072,
  maxImagePixels: 6_500_000,
  maxImageBytes: 4 * 1024 * 1024,
  // The API accepts 20 MB per request in all; base64 adds a third, so this is what the raw images may add up to.
  maxRequestImageBytes: 13 * 1024 * 1024,
  imageMediaTypes: ["image/png", "image/jpeg", "image/webp"],
  structuredOutput: "json_schema",
  jsonSchemaRules: GEMINI_SCHEMA_RULES,
};

/** Attempts in all for failures worth retrying, and the waits between them. */
const RETRY_DELAYS_MS = [1_000, 4_000];

type ThinkingLevel = "low" | "medium" | "high" | "xhigh";

/** Current models have no "minimal" level and no level above "xhigh". */
function thinkingLevel(effort: ReasoningEffort | undefined): ThinkingLevel | undefined {
  if (!effort) return undefined;
  if (effort === "minimal") return "low";
  if (effort === "max") return "xhigh";
  return effort;
}

/** Codes with which the API says it will not produce the content. */
const BLOCKED_CODES = new Set(["safety", "recitation", "prohibited_content", "blocklist"]);

interface InteractionResponse {
  status?: string;
  model?: string;
  steps?: { type?: string; content?: { type?: string; text?: string }[] }[];
  usage?: { total_input_tokens?: number; total_output_tokens?: number; total_thought_tokens?: number };
  error?: { code?: string | number; message?: string };
}

function stopReason(body: InteractionResponse): StopReason {
  if (body.error && BLOCKED_CODES.has(String(body.error.code))) return "refusal";
  if (body.status === "completed") return "end";
  // The only documented way to end incomplete is running out of output tokens.
  if (body.status === "incomplete") return "max_tokens";
  return "other";
}

/** The API reports errors as `{ error }` or, for a rejected key, as a list with one such object. */
function errorOf(payload: unknown): { code: string; message: string; reason: string | null } {
  const first = Array.isArray(payload) ? payload[0] : payload;
  const error = (first as { error?: { code?: unknown; message?: unknown; status?: unknown; details?: { reason?: unknown }[] } } | null)?.error;
  const reason = error?.details?.find((detail) => typeof detail.reason === "string")?.reason;
  return {
    code: String(error?.status ?? error?.code ?? ""),
    message: typeof error?.message === "string" ? error.message : "",
    reason: typeof reason === "string" ? reason : null,
  };
}

function classifyHttp(status: number, payload: unknown): ProviderError {
  const { code, message, reason } = errorOf(payload);
  // Only the status and the API's own message: request bodies are never echoed.
  const detail = message ? `: ${message.slice(0, 300)}` : "";
  if (status === 401 || status === 403 || reason === "API_KEY_INVALID" || code === "authentication" || code === "permission_denied") {
    return new ProviderError("auth", "Gemini rejected the API key", status);
  }
  if (status === 429) return new ProviderError("rate_limited", "Gemini rate limit or quota reached", status);
  if (status === 408 || status === 504) return new ProviderError("timeout", "Gemini took too long to answer", status);
  if (status >= 500) return new ProviderError("server", `Gemini server error (${status})`, status);
  return new ProviderError("bad_request", `Gemini rejected the request (${status})${detail}`, status);
}

function classifyThrown(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError") return new ProviderError("timeout", "Gemini request timed out", undefined, { cause: error });
  if (name === "AbortError") return new ProviderError("timeout", "Gemini request was aborted", undefined, { cause: error });
  return new ProviderError("network", "Could not reach the Gemini API", undefined, { cause: error });
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });

export class GeminiProvider implements LlmProvider {
  readonly id = "gemini" as const;
  readonly capabilities: ProviderCapabilities;
  private readonly url: string;

  constructor(
    private readonly endpoint: LlmEndpoint,
    private readonly apiKey: string,
    /** Injectable for tests. */
    private readonly fetcher: typeof fetch = fetch,
    private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void> = wait,
  ) {
    this.capabilities = {
      ...DEFAULT_CAPABILITIES,
      maxImageLongEdgePx: endpoint.maxImageLongEdgePx ?? DEFAULT_CAPABILITIES.maxImageLongEdgePx,
      maxImagePixels: endpoint.maxImagePixels ?? DEFAULT_CAPABILITIES.maxImagePixels,
    };
    this.url = `${(endpoint.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "")}/interactions`;
  }

  async generateStructured(request: StructuredRequest): Promise<StructuredResponse> {
    const started = performance.now();
    const level = thinkingLevel(this.endpoint.reasoningEffort);

    const body = JSON.stringify({
      model: this.endpoint.model,
      store: false,
      system_instruction: request.system,
      input: request.content.map((part) =>
        part.type === "text"
          ? { type: "text", text: part.text }
          : { type: "image", data: part.data.toString("base64"), mime_type: part.mediaType },
      ),
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: sanitizeJsonSchema(request.jsonSchema, this.capabilities.jsonSchemaRules),
      },
      generation_config: {
        max_output_tokens: request.maxOutputTokens,
        ...(level ? { thinking_level: level } : {}),
        ...(this.endpoint.temperature !== undefined ? { temperature: this.endpoint.temperature } : {}),
      },
    });

    for (let attempt = 0; ; attempt += 1) {
      try {
        const answer = await this.send(body, request.signal);
        const text = (answer.steps ?? [])
          .filter((step) => step.type === "model_output")
          .flatMap((step) => step.content ?? [])
          .filter((part) => part.type === "text" && typeof part.text === "string")
          .map((part) => part.text)
          .join("");
        return {
          text,
          servedModel: answer.model ?? this.endpoint.model,
          fallbackUsed: false,
          stopReason: stopReason(answer),
          usage: {
            inputTokens: answer.usage?.total_input_tokens ?? 0,
            outputTokens: (answer.usage?.total_output_tokens ?? 0) + (answer.usage?.total_thought_tokens ?? 0),
          },
          latencyMs: Math.round(performance.now() - started),
        };
      } catch (error) {
        const failure = classifyThrown(error);
        const delay = RETRY_DELAYS_MS[attempt];
        // The caller giving up (job timeout, lost lease) is never retried here.
        if (!failure.retryable || delay === undefined || request.signal?.aborted) throw failure;
        await this.sleep(delay, request.signal).catch(() => {
          throw failure;
        });
      }
    }
  }

  private async send(body: string, signal?: AbortSignal): Promise<InteractionResponse> {
    const limits = [AbortSignal.timeout(this.endpoint.timeoutMs), ...(signal ? [signal] : [])];
    const response = await this.fetcher(this.url, {
      method: "POST",
      headers: { "x-goog-api-key": this.apiKey, "Content-Type": "application/json", "Api-Revision": API_REVISION },
      body,
      signal: AbortSignal.any(limits),
    });

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      // An error page instead of JSON: the status alone decides.
    }
    if (!response.ok) throw classifyHttp(response.status, payload);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new ProviderError("server", "Gemini answered with something that is not an interaction", response.status);
    }
    return payload as InteractionResponse;
  }
}
