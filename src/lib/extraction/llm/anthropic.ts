/**
 * Anthropic (Claude) adapter.
 *
 * - Structured output through `output_config.format` (JSON Schema). The API
 *   accepts a subset of JSON Schema, so lengths, ranges and patterns are
 *   dropped here and enforced afterwards by the Zod schema.
 * - Effort through `output_config.effort` when the profile sets one. Thinking
 *   is left to the model's default (adaptive).
 * - No temperature: current Claude models reject sampling parameters.
 * - Server-side refusal fallback is on; the model that really answered is
 *   reported back and stored with the extraction.
 * - Streaming, so long answers never hit HTTP timeouts.
 *
 * The model name comes from the extractor profile; nothing here names one.
 */
import Anthropic from "@anthropic-ai/sdk";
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

const CLAUDE_SCHEMA_RULES: JsonSchemaRules = {
  dropKeywords: [
    "minimum",
    "maximum",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "multipleOf",
    "minLength",
    "maxLength",
    "pattern",
    "minItems",
    "maxItems",
    "uniqueItems",
  ],
  allowedFormats: ["date-time", "time", "date", "duration", "email", "hostname", "uri", "ipv4", "ipv6", "uuid"],
  closeObjects: true,
};

/** Limits of current Claude models; a profile can lower them for older ones. */
const DEFAULT_CAPABILITIES: ProviderCapabilities = {
  maxImagesPerRequest: 100,
  maxImageLongEdgePx: 2576,
  maxImagePixels: 3_750_000,
  maxImageBytes: 5 * 1024 * 1024,
  imageMediaTypes: ["image/png", "image/jpeg", "image/webp"],
  structuredOutput: "json_schema",
  jsonSchemaRules: CLAUDE_SCHEMA_RULES,
};

const REFUSAL_FALLBACK_BETA = "server-side-fallback-2026-07-01";

/**
 * The API refuses `output_config.format` schemas with more than this many
 * nullable or union-typed parameters. Extraction schemas are full of nullable
 * fields (null = "not in the document"), so larger schemas go in the system
 * prompt instead and the answer is validated afterwards (Zod + one retry).
 */
const MAX_UNION_PARAMETERS = 16;

/** Counts schema nodes with `anyOf` or a list of types, as the API does. */
export function countUnionParameters(schema: unknown): number {
  if (Array.isArray(schema)) return schema.reduce((total: number, item) => total + countUnionParameters(item), 0);
  if (!schema || typeof schema !== "object") return 0;
  const node = schema as Record<string, unknown>;
  const own = Array.isArray(node.anyOf) || Array.isArray(node.type) ? 1 : 0;
  return own + Object.values(node).reduce((total: number, value) => total + countUnionParameters(value), 0);
}

function schemaInPrompt(system: string, schema: Record<string, unknown>): string {
  return `${system}

## Output format

Answer with a single JSON object and nothing else: no code fences, no text before or after. It must validate against this JSON Schema:

${JSON.stringify(schema)}`;
}

type ClaudeEffort = "low" | "medium" | "high" | "xhigh" | "max";

function claudeEffort(effort: ReasoningEffort | undefined): ClaudeEffort | undefined {
  if (!effort) return undefined;
  return effort === "minimal" ? "low" : effort;
}

function stopReason(reason: string | null): StopReason {
  if (reason === "end_turn") return "end";
  if (reason === "max_tokens" || reason === "model_context_window_exceeded") return "max_tokens";
  if (reason === "refusal") return "refusal";
  return "other";
}

function classify(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  const options = { cause: error };
  if (error instanceof Anthropic.APIConnectionTimeoutError) return new ProviderError("timeout", "Anthropic request timed out", undefined, options);
  if (error instanceof Anthropic.APIUserAbortError) return new ProviderError("timeout", "Anthropic request was aborted", undefined, options);
  if (error instanceof Anthropic.APIConnectionError) return new ProviderError("network", "Could not reach the Anthropic API", undefined, options);
  if (error instanceof Anthropic.RateLimitError) return new ProviderError("rate_limited", "Anthropic rate limit reached", 429, options);
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new ProviderError("auth", "Anthropic rejected the API key", error.status, options);
  }
  if (error instanceof Anthropic.InternalServerError) {
    return new ProviderError("server", `Anthropic server error (${error.status})`, error.status, options);
  }
  if (error instanceof Anthropic.APIError) {
    // Only the status and the API's own message: request bodies are never echoed.
    return new ProviderError("bad_request", `Anthropic rejected the request (${error.status}): ${error.message}`, error.status, options);
  }
  return new ProviderError("network", "Unexpected error calling Anthropic", undefined, options);
}

export class AnthropicProvider implements LlmProvider {
  readonly id = "anthropic" as const;
  readonly capabilities: ProviderCapabilities;
  private readonly client: Anthropic;

  constructor(
    private readonly endpoint: LlmEndpoint,
    apiKey: string,
  ) {
    this.capabilities = {
      ...DEFAULT_CAPABILITIES,
      maxImageLongEdgePx: endpoint.maxImageLongEdgePx ?? DEFAULT_CAPABILITIES.maxImageLongEdgePx,
      maxImagePixels: endpoint.maxImagePixels ?? DEFAULT_CAPABILITIES.maxImagePixels,
    };
    this.client = new Anthropic({
      apiKey,
      baseURL: endpoint.baseUrl,
      timeout: endpoint.timeoutMs,
      maxRetries: 2,
    });
  }

  async generateStructured(request: StructuredRequest): Promise<StructuredResponse> {
    const started = performance.now();
    const effort = claudeEffort(this.endpoint.reasoningEffort);

    const content: Anthropic.Beta.BetaContentBlockParam[] = request.content.map((part) =>
      part.type === "text"
        ? { type: "text", text: part.text }
        : { type: "image", source: { type: "base64", media_type: part.mediaType, data: part.data.toString("base64") } },
    );

    const enforced = sanitizeJsonSchema(request.jsonSchema, this.capabilities.jsonSchemaRules);
    const useOutputFormat = countUnionParameters(enforced) <= MAX_UNION_PARAMETERS;
    // In the prompt, the sanitized schema is enough: patterns and ranges are
    // enforced by validation afterwards, and leaving them out saves tokens.
    const system = useOutputFormat ? request.system : schemaInPrompt(request.system, enforced);

    try {
      const stream = this.client.beta.messages.stream(
        {
          model: this.endpoint.model,
          max_tokens: request.maxOutputTokens,
          betas: [REFUSAL_FALLBACK_BETA],
          fallbacks: "default",
          // The system prompt (with the schema, when it goes there) is identical
          // for every document, so it is cached.
          system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
          messages: [{ role: "user", content }],
          output_config: {
            ...(useOutputFormat ? { format: { type: "json_schema", schema: enforced } } : {}),
            ...(effort ? { effort } : {}),
          },
        },
        { signal: request.signal },
      );
      const message = await stream.finalMessage();

      const text = message.content
        .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === "text")
        .map((block) => block.text)
        .join("");
      const usage = message.usage;
      const iterations = (usage as { iterations?: { type?: string }[] | null }).iterations ?? [];

      return {
        text,
        servedModel: message.model,
        fallbackUsed: iterations.some((entry) => entry.type === "fallback_message"),
        stopReason: stopReason(message.stop_reason),
        usage: {
          inputTokens:
            usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
          outputTokens: usage.output_tokens,
        },
        latencyMs: Math.round(performance.now() - started),
      };
    } catch (error) {
      throw classify(error);
    }
  }
}
