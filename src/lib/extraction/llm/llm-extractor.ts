/**
 * Extractor backed by one vision LLM through a provider adapter.
 *
 * Flow: fit page images to the provider's limits → one structured-output call
 * → validate with the Zod schema → if invalid, one retry that feeds the
 * validation errors back → shared deterministic rules (finalizeAlbaran).
 *
 * Logs carry counts, codes and timings only, never document content.
 */
import { z } from "zod";
import type { ExtractorProfile } from "@/lib/config/settings";
import { estimateCost } from "@/lib/extraction/cost";
import { finalizeAlbaran } from "@/lib/extraction/albaran/finalize";
import { zodToJsonSchema } from "@/lib/extraction/json-schema";
import { ALBARAN_PROMPT_V1 } from "@/lib/extraction/prompts/albaran-v1";
import { ALBARAN_SCHEMA_VERSION, albaranExtractionSchema, type AlbaranExtraction } from "@/lib/extraction/schema/albaran";
import {
  ExtractionError,
  type ExtractionContext,
  type ExtractionErrorCode,
  type ExtractionInput,
  type ExtractionMeta,
  type ExtractionResult,
  type Extractor,
} from "@/lib/extraction/types";
import { silentLogger } from "@/lib/log";
import { fitImage } from "@/lib/preprocess/fit-image";
import { ProviderError, type ContentPart, type LlmProvider, type ProviderErrorKind } from "./provider";

/** Room for thinking plus a long list of lines. */
const DEFAULT_MAX_OUTPUT_TOKENS = 32_000;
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

type ParsedAnswer = { ok: true; raw: unknown; data: AlbaranExtraction } | { ok: false; raw: unknown; problems: string[] };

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

function parseAnswer(text: string): ParsedAnswer {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonFromAnswer(text));
  } catch {
    return { ok: false, raw: text, problems: ["The answer is not valid JSON. Answer with the JSON object only."] };
  }
  const result = albaranExtractionSchema.safeParse(raw);
  if (result.success) return { ok: true, raw, data: result.data };
  return { ok: false, raw, problems: describeIssues(result.error) };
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

export class LlmExtractor implements Extractor {
  readonly profileId: string;

  constructor(
    private readonly profile: ExtractorProfile,
    private readonly provider: LlmProvider,
  ) {
    if (profile.kind !== "llm" || !profile.llm) {
      throw new ExtractionError("configuration", `Profile "${profile.id}" is not an LLM extractor`, false);
    }
    this.profileId = profile.id;
  }

  async extract(input: ExtractionInput, ctx: ExtractionContext): Promise<ExtractionResult> {
    const endpoint = this.profile.llm!;
    const capabilities = this.provider.capabilities;
    const log = (ctx.logger ?? silentLogger).child({ extractor: this.profileId, provider: this.provider.id });

    if (input.pages.length === 0) throw new ExtractionError("unsupported_input", "The document has no pages", false);
    if (input.pages.length > capabilities.maxImagesPerRequest) {
      throw new ExtractionError(
        "unsupported_input",
        `The document has ${input.pages.length} pages; this extractor accepts ${capabilities.maxImagesPerRequest}`,
        false,
      );
    }

    const prompt = ALBARAN_PROMPT_V1;
    const system = prompt.system({
      ownTaxIds: ctx.ownTaxIds,
      orderNumberPattern: ctx.settings.patterns.orderNumber,
      obraPattern: ctx.settings.patterns.obra,
    });
    const images = await Promise.all(
      input.pages.map((page) =>
        fitImage(page, {
          maxLongEdgePx: capabilities.maxImageLongEdgePx,
          maxPixels: capabilities.maxImagePixels,
          maxBytes: capabilities.maxImageBytes,
          mediaTypes: capabilities.imageMediaTypes,
        }),
      ),
    );
    const pageParts: ContentPart[] = images.flatMap((image) => [
      { type: "text", text: `Página ${image.pageNumber}` } as const,
      { type: "image", mediaType: image.mediaType, data: image.data } as const,
    ]);
    const jsonSchema = zodToJsonSchema(albaranExtractionSchema);

    const totals = { tokensIn: 0, tokensOut: 0, latencyMs: 0, attempts: 0 };
    let servedModel = endpoint.model;
    const meta = (): ExtractionMeta => {
      const cost = estimateCost(this.profile.pricing, { ...totals, pages: images.length });
      return {
        extractorProfile: this.profileId,
        extractorKind: this.profile.kind,
        provider: this.provider.id,
        model: servedModel,
        promptVersion: prompt.version,
        schemaVersion: ALBARAN_SCHEMA_VERSION,
        inputStrategy: "page_images",
        dataResidency: this.profile.dataResidency,
        tokensIn: totals.tokensIn,
        tokensOut: totals.tokensOut,
        pagesProcessed: images.length,
        estimatedCost: cost?.amount ?? null,
        costCurrency: cost?.currency ?? null,
        latencyMs: totals.latencyMs,
        attempts: totals.attempts,
      };
    };

    let instructions = prompt.user(images.length);
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      let response;
      try {
        response = await this.provider.generateStructured({
          system,
          content: [{ type: "text", text: instructions }, ...pageParts],
          jsonSchema,
          maxOutputTokens: endpoint.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
          signal: ctx.signal,
        });
      } catch (error) {
        if (error instanceof ProviderError) {
          log.warn("extraction.provider_error", { attempt, kind: error.kind, status: error.status ?? null });
          throw new ExtractionError(PROVIDER_ERROR_CODES[error.kind], error.message, error.retryable, meta(), { cause: error });
        }
        throw error;
      }

      totals.attempts += 1;
      totals.tokensIn += response.usage.inputTokens;
      totals.tokensOut += response.usage.outputTokens;
      totals.latencyMs += response.latencyMs;
      servedModel = response.servedModel;
      log.info("extraction.attempt", {
        attempt,
        stopReason: response.stopReason,
        tokensIn: response.usage.inputTokens,
        tokensOut: response.usage.outputTokens,
        latencyMs: response.latencyMs,
        fallbackUsed: response.fallbackUsed,
      });

      if (response.stopReason === "refusal") {
        throw new ExtractionError("refusal", "The model declined to process the document", false, meta());
      }
      if (response.stopReason === "max_tokens") {
        throw new ExtractionError("truncated", "The answer was cut off by the output token limit", false, meta());
      }

      const parsed = parseAnswer(response.text);
      if (parsed.ok) {
        const finalized = finalizeAlbaran(parsed.data, {
          settings: ctx.settings,
          ownTaxIds: ctx.ownTaxIds,
          today: ctx.today,
        });
        return {
          data: finalized.data,
          rawOutput: parsed.raw,
          issues: finalized.issues,
          overallConfidence: finalized.overallConfidence,
          meta: meta(),
        };
      }

      log.warn("extraction.invalid_output", { attempt, problems: parsed.problems.length });
      instructions = `${prompt.user(images.length)}\n\n${prompt.retry(response.text, parsed.problems)}`;
    }

    throw new ExtractionError(
      "invalid_output",
      `The answer did not match the schema after ${MAX_ATTEMPTS} attempts`,
      false,
      meta(),
    );
  }
}
