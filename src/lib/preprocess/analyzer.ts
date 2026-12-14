/**
 * Page analyzers answer stage 0's questions about a file's pages: orientation,
 * legibility, document boundaries and document type. Like extractors, they
 * sit behind an interface so a local model can do the job when documents may
 * not leave the network.
 */
import Decimal from "decimal.js";
import type { z } from "zod";
import type { ExtractorProfile } from "@/lib/config/settings";
import type { DataResidency } from "@/lib/domain/document";
import { estimateCost } from "@/lib/extraction/cost";
import { imageByteBudget, type ContentPart, type LlmProvider } from "@/lib/extraction/llm/provider";
import { callStructured, type CallUsage } from "@/lib/extraction/llm/structured-call";
import { ExtractionError, type PageImage } from "@/lib/extraction/types";
import { silentLogger, type Logger } from "@/lib/log";
import { fitImage } from "./fit-image";
import {
  orientationCheckSchema,
  PAGE_ANALYSIS_SCHEMA_VERSION,
  pageAnalysisSchema,
  type OrientationCheck,
  type PageAnalysis,
} from "./page-analysis";
import { PAGE_ANALYSIS_PROMPT_V1 } from "./page-analysis-prompt-v1";

/** Usage of one or more analyzer calls on a file. */
export interface AnalysisMeta {
  analyzerProfile: string;
  provider: string | null;
  model: string | null;
  promptVersion: string;
  schemaVersion: string;
  dataResidency: DataResidency;
  tokensIn: number;
  tokensOut: number;
  /** Decimal string; null when the profile has no token prices. */
  estimatedCost: string | null;
  costCurrency: string | null;
  latencyMs: number;
  /** Model calls made, including retries. */
  calls: number;
}

export interface AnalyzeOptions {
  /** Long edge the pages are downscaled to before being sent. */
  longEdgePx: number;
  signal?: AbortSignal;
  logger?: Logger;
}

export interface PageAnalyzer {
  readonly profileId: string;
  /** Orientation, legibility, grouping and type of every page given. */
  analyze(pages: PageImage[], options: AnalyzeOptions): Promise<{ analysis: PageAnalysis; meta: AnalysisMeta }>;
  /** Only where the top of the text is, for pages that were just turned. */
  checkOrientation(pages: PageImage[], options: AnalyzeOptions): Promise<{ check: OrientationCheck; meta: AnalysisMeta }>;
}

/** Small answers: a few fields per page plus thinking. */
const MAX_OUTPUT_TOKENS = 8_000;

export class LlmPageAnalyzer implements PageAnalyzer {
  readonly profileId: string;

  constructor(
    private readonly profile: ExtractorProfile,
    private readonly provider: LlmProvider,
  ) {
    if (profile.kind !== "llm" || !profile.llm) {
      throw new ExtractionError("configuration", `Profile "${profile.id}" cannot analyze pages: it is not an LLM profile`, false);
    }
    this.profileId = profile.id;
  }

  async analyze(pages: PageImage[], options: AnalyzeOptions) {
    const prompt = PAGE_ANALYSIS_PROMPT_V1;
    const { data, meta } = await this.call(pages, options, {
      schema: pageAnalysisSchema,
      system: prompt.system(),
      instructions: prompt.user(pages.length),
      event: "page_analysis",
    });
    return { analysis: data, meta };
  }

  async checkOrientation(pages: PageImage[], options: AnalyzeOptions) {
    const prompt = PAGE_ANALYSIS_PROMPT_V1;
    const { data, meta } = await this.call(pages, options, {
      schema: orientationCheckSchema,
      system: prompt.orientationSystem(),
      instructions: prompt.orientationUser(pages.length),
      event: "orientation_check",
    });
    return { check: data, meta };
  }

  private meta(usage: Partial<CallUsage>): AnalysisMeta {
    const tokensIn = usage.tokensIn ?? 0;
    const tokensOut = usage.tokensOut ?? 0;
    // Per-page prices are for extraction; analysis is costed by tokens only.
    const cost = estimateCost({ ...this.profile.pricing, perPage: undefined }, { tokensIn, tokensOut, pages: 0 });
    return {
      analyzerProfile: this.profileId,
      provider: this.provider.id,
      model: usage.model ?? this.profile.llm!.model,
      promptVersion: PAGE_ANALYSIS_PROMPT_V1.version,
      schemaVersion: PAGE_ANALYSIS_SCHEMA_VERSION,
      dataResidency: this.profile.dataResidency,
      tokensIn,
      tokensOut,
      estimatedCost: cost?.amount ?? null,
      costCurrency: cost?.currency ?? null,
      latencyMs: usage.latencyMs ?? 0,
      calls: usage.attempts ?? 0,
    };
  }

  private async call<T>(
    pages: PageImage[],
    options: AnalyzeOptions,
    request: { schema: z.ZodType<T>; system: string; instructions: string; event: string },
  ): Promise<{ data: T; meta: AnalysisMeta }> {
    const capabilities = this.provider.capabilities;
    const log = (options.logger ?? silentLogger).child({ analyzer: this.profileId, provider: this.provider.id });

    if (pages.length === 0) throw new ExtractionError("unsupported_input", "There are no pages to analyze", false);
    if (pages.length > capabilities.maxImagesPerRequest) {
      throw new ExtractionError(
        "unsupported_input",
        `The file has ${pages.length} pages; this analyzer accepts ${capabilities.maxImagesPerRequest}`,
        false,
      );
    }

    const images = await Promise.all(
      pages.map((page) =>
        fitImage(page, {
          maxLongEdgePx: Math.min(options.longEdgePx, capabilities.maxImageLongEdgePx),
          maxPixels: capabilities.maxImagePixels,
          maxBytes: imageByteBudget(capabilities, pages.length),
          mediaTypes: capabilities.imageMediaTypes,
        }),
      ),
    );
    const parts: ContentPart[] = images.flatMap((image) => [
      { type: "text", text: `Página ${image.pageNumber}` } as const,
      { type: "image", mediaType: image.mediaType, data: image.data } as const,
    ]);

    try {
      const call = await callStructured({
        provider: this.provider,
        schema: request.schema,
        system: request.system,
        instructions: request.instructions,
        parts,
        retry: PAGE_ANALYSIS_PROMPT_V1.retry,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        signal: options.signal,
        log,
        event: request.event,
      });
      return { data: call.data, meta: this.meta(call.usage) };
    } catch (error) {
      if (error instanceof ExtractionError) {
        throw new ExtractionError(error.code, error.message, error.retryable, this.meta(error.meta ?? {}), { cause: error.cause });
      }
      throw error;
    }
  }
}

/** Adds up the usage of several analyzer calls on the same file. */
export function addAnalysisMeta(a: AnalysisMeta, b: AnalysisMeta): AnalysisMeta {
  const cost =
    a.estimatedCost === null && b.estimatedCost === null
      ? null
      : new Decimal(a.estimatedCost ?? 0).plus(b.estimatedCost ?? 0).toFixed(6);
  return {
    ...a,
    model: b.model ?? a.model,
    tokensIn: a.tokensIn + b.tokensIn,
    tokensOut: a.tokensOut + b.tokensOut,
    estimatedCost: cost,
    costCurrency: a.costCurrency ?? b.costCurrency,
    latencyMs: a.latencyMs + b.latencyMs,
    calls: a.calls + b.calls,
  };
}
