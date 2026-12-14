/**
 * Extractor backed by one vision LLM through a provider adapter.
 *
 * Flow: fit page images to the provider's limits → one validated model call
 * (Zod schema, one retry with the validation errors; see structured-call.ts)
 * → shared deterministic rules (finalizeAlbaran).
 *
 * Logs carry counts, codes and timings only, never document content.
 */
import type { ExtractorProfile } from "@/lib/config/settings";
import { estimateCost } from "@/lib/extraction/cost";
import { finalizeAlbaran } from "@/lib/extraction/albaran/finalize";
import { ALBARAN_PROMPT_V1 } from "@/lib/extraction/prompts/albaran-v1";
import { ALBARAN_SCHEMA_VERSION, albaranExtractionSchema } from "@/lib/extraction/schema/albaran";
import {
  ExtractionError,
  type ExtractionContext,
  type ExtractionInput,
  type ExtractionMeta,
  type ExtractionResult,
  type Extractor,
} from "@/lib/extraction/types";
import { silentLogger } from "@/lib/log";
import { fitImage } from "@/lib/preprocess/fit-image";
import { imageByteBudget, type ContentPart, type LlmProvider } from "./provider";
import { callStructured, type CallUsage } from "./structured-call";

/** Room for thinking plus a long list of lines. */
const DEFAULT_MAX_OUTPUT_TOKENS = 32_000;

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
    const images = await Promise.all(
      input.pages.map((page) =>
        fitImage(page, {
          maxLongEdgePx: capabilities.maxImageLongEdgePx,
          maxPixels: capabilities.maxImagePixels,
          maxBytes: imageByteBudget(capabilities, input.pages.length),
          mediaTypes: capabilities.imageMediaTypes,
        }),
      ),
    );
    const parts: ContentPart[] = images.flatMap((image) => [
      { type: "text", text: `Página ${image.pageNumber}` } as const,
      { type: "image", mediaType: image.mediaType, data: image.data } as const,
    ]);

    const meta = (usage: Partial<CallUsage>): ExtractionMeta => {
      const tokensIn = usage.tokensIn ?? 0;
      const tokensOut = usage.tokensOut ?? 0;
      const cost = estimateCost(this.profile.pricing, { tokensIn, tokensOut, pages: images.length });
      return {
        extractorProfile: this.profileId,
        extractorKind: this.profile.kind,
        provider: this.provider.id,
        model: usage.model ?? endpoint.model,
        promptVersion: prompt.version,
        schemaVersion: ALBARAN_SCHEMA_VERSION,
        inputStrategy: "page_images",
        dataResidency: this.profile.dataResidency,
        tokensIn,
        tokensOut,
        pagesProcessed: images.length,
        estimatedCost: cost?.amount ?? null,
        costCurrency: cost?.currency ?? null,
        latencyMs: usage.latencyMs ?? 0,
        attempts: usage.attempts ?? 0,
      };
    };

    let call;
    try {
      call = await callStructured({
        provider: this.provider,
        schema: albaranExtractionSchema,
        system: prompt.system({
          ownTaxIds: ctx.ownTaxIds,
          orderNumberPattern: ctx.settings.patterns.orderNumber,
          obraPattern: ctx.settings.patterns.obra,
        }),
        instructions: prompt.user(images.length),
        parts,
        retry: prompt.retry,
        maxOutputTokens: endpoint.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
        signal: ctx.signal,
        log,
        event: "extraction",
      });
    } catch (error) {
      if (error instanceof ExtractionError) {
        // Same failure, with the full description of the extraction attached.
        throw new ExtractionError(error.code, error.message, error.retryable, meta(error.meta ?? {}), { cause: error.cause });
      }
      throw error;
    }

    const finalized = finalizeAlbaran(call.data, {
      settings: ctx.settings,
      ownTaxIds: ctx.ownTaxIds,
      today: ctx.today,
    });
    return {
      data: finalized.data,
      rawOutput: call.raw,
      issues: finalized.issues,
      overallConfidence: finalized.overallConfidence,
      meta: meta(call.usage),
    };
  }
}
