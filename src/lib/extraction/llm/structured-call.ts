/**
 * One validated answer from a model: call the provider, parse the JSON,
 * validate it with a Zod schema and, if it is invalid, retry once feeding the
 * validation errors back. Shared by the extractor and the page analyzer.
 *
 * Failures are thrown as ExtractionError with the tokens already spent in
 * `meta`, so cost is never lost. Logs carry counts and codes only.
 */
import { z } from "zod";
import { zodToJsonSchema } from "@/lib/extraction/json-schema";
import { ExtractionError, type ExtractionErrorCode } from "@/lib/extraction/types";
import type { Logger } from "@/lib/log";
import { ProviderError, type ContentPart, type LlmProvider, type ProviderErrorKind } from "./provider";

/** The first call plus one retry with the validation errors. */
const MAX_ATTEMPTS = 2;
const MAX_REPORTED_PROBLEMS = 25;

const PROVIDER_ERROR_CODES: Record<ProviderErrorKind, ExtractionErrorCode> = {
  auth: "configuration",
  bad_request: "provider_error",
  rate_limited: "rate_limited",
  timeout: "timeout",
  server: "provider_error",
  network: "provider_error",
};

export interface StructuredCallOptions<T> {
  provider: LlmProvider;
  schema: z.ZodType<T>;
  system: string;
  /** Text placed before the other parts; the retry text is appended to it. */
  instructions: string;
  /** Page labels and images. */
  parts: ContentPart[];
  /** Wording of the retry request (part of the versioned prompt). */
  retry: (previousAnswer: string, problems: readonly string[]) => string;
  maxOutputTokens: number;
  signal?: AbortSignal;
  log: Logger;
  /** Prefix of the log events, e.g. "extraction". */
  event: string;
}

export interface CallUsage {
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  attempts: number;
  /** Model that answered last, as reported by the provider. */
  model: string | null;
}

export interface StructuredCallResult<T> {
  data: T;
  raw: unknown;
  usage: CallUsage;
}

/**
 * The JSON object inside an answer. Providers that are not forced into a
 * schema sometimes wrap it in a code fence or add a sentence around it.
 */
export function jsonFromAnswer(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) return trimmed;
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  return start >= 0 && end > start ? trimmed.slice(start, end + 1) : trimmed;
}

function describeIssues(error: z.ZodError): string[] {
  const problems = error.issues
    .slice(0, MAX_REPORTED_PROBLEMS)
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
  if (error.issues.length > MAX_REPORTED_PROBLEMS) {
    problems.push(`…and ${error.issues.length - MAX_REPORTED_PROBLEMS} more of the same kind`);
  }
  return problems;
}

export async function callStructured<T>(options: StructuredCallOptions<T>): Promise<StructuredCallResult<T>> {
  const { provider, schema, log, event } = options;
  const jsonSchema = zodToJsonSchema(schema);
  const usage: CallUsage = { tokensIn: 0, tokensOut: 0, latencyMs: 0, attempts: 0, model: null };

  let instructions = options.instructions;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    let response;
    try {
      response = await provider.generateStructured({
        system: options.system,
        content: [{ type: "text", text: instructions }, ...options.parts],
        jsonSchema,
        maxOutputTokens: options.maxOutputTokens,
        signal: options.signal,
      });
    } catch (error) {
      if (error instanceof ProviderError) {
        log.warn(`${event}.provider_error`, { attempt, kind: error.kind, status: error.status ?? null });
        throw new ExtractionError(PROVIDER_ERROR_CODES[error.kind], error.message, error.retryable, { ...usage }, { cause: error });
      }
      throw error;
    }

    usage.attempts += 1;
    usage.tokensIn += response.usage.inputTokens;
    usage.tokensOut += response.usage.outputTokens;
    usage.latencyMs += response.latencyMs;
    usage.model = response.servedModel;
    log.info(`${event}.attempt`, {
      attempt,
      stopReason: response.stopReason,
      tokensIn: response.usage.inputTokens,
      tokensOut: response.usage.outputTokens,
      latencyMs: response.latencyMs,
      fallbackUsed: response.fallbackUsed,
    });

    if (response.stopReason === "refusal") {
      throw new ExtractionError("refusal", "The model declined to process the document", false, { ...usage });
    }
    if (response.stopReason === "max_tokens") {
      throw new ExtractionError("truncated", "The answer was cut off by the output token limit", false, { ...usage });
    }

    let problems: string[];
    try {
      const raw: unknown = JSON.parse(jsonFromAnswer(response.text));
      const result = schema.safeParse(raw);
      if (result.success) return { data: result.data, raw, usage };
      problems = describeIssues(result.error);
    } catch {
      problems = ["The answer is not valid JSON. Answer with the JSON object only."];
    }

    log.warn(`${event}.invalid_output`, { attempt, problems: problems.length });
    instructions = `${options.instructions}\n\n${options.retry(response.text, problems)}`;
  }

  throw new ExtractionError(
    "invalid_output",
    `The answer did not match the schema after ${MAX_ATTEMPTS} attempts`,
    false,
    { ...usage },
  );
}
