import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type ExtractorProfile } from "@/lib/config/settings";
import { collectKeywords, sanitizeJsonSchema, zodToJsonSchema } from "@/lib/extraction/json-schema";
import { countUnionParameters } from "@/lib/extraction/llm/anthropic";
import { LlmExtractor } from "@/lib/extraction/llm/llm-extractor";
import { jsonFromAnswer } from "@/lib/extraction/llm/structured-call";
import { ProviderError, type LlmProvider, type StructuredRequest, type StructuredResponse } from "@/lib/extraction/llm/provider";
import { albaranExtractionSchema } from "@/lib/extraction/schema/albaran";
import { ExtractionError, type PageImage } from "@/lib/extraction/types";
import { albaran, field, OWN_TAX_ID, TODAY } from "./fixtures";

const PROFILE: ExtractorProfile = {
  id: "test-llm",
  label: "Test",
  kind: "llm",
  enabled: true,
  dataResidency: "non_eu",
  llm: { provider: "anthropic", model: "test-model", timeoutMs: 1000 },
  pricing: { currency: "USD", inputPerMillionTokens: "4", outputPerMillionTokens: "20" },
};

const CTX = { settings: DEFAULT_SETTINGS, ownTaxIds: [OWN_TAX_ID], today: TODAY };

type Reply = Partial<StructuredResponse> | Error;

/** A provider that replays canned answers and records what it was asked. */
class FakeProvider implements LlmProvider {
  readonly id = "anthropic" as const;
  readonly requests: StructuredRequest[] = [];
  readonly capabilities = {
    maxImagesPerRequest: 5,
    maxImageLongEdgePx: 1000,
    maxImagePixels: 500_000,
    maxImageBytes: 5 * 1024 * 1024,
    imageMediaTypes: ["image/png", "image/jpeg"] as const,
    structuredOutput: "json_schema" as const,
    jsonSchemaRules: { dropKeywords: [], allowedFormats: [], closeObjects: true },
  };

  constructor(private readonly replies: Reply[]) {}

  async generateStructured(request: StructuredRequest): Promise<StructuredResponse> {
    this.requests.push(request);
    const reply = this.replies.shift();
    if (!reply) throw new Error("No more canned replies");
    if (reply instanceof Error) throw reply;
    return {
      text: "{}",
      servedModel: "test-model",
      fallbackUsed: false,
      stopReason: "end",
      usage: { inputTokens: 1000, outputTokens: 500 },
      latencyMs: 10,
      ...reply,
    };
  }
}

let page: PageImage;
beforeAll(async () => {
  // A blank "scan" larger than the fake provider's limits, so it must be downscaled.
  const data = await sharp({ create: { width: 2000, height: 1400, channels: 3, background: "#ffffff" } }).png().toBuffer();
  page = { pageNumber: 1, mediaType: "image/png", data, widthPx: 2000, heightPx: 1400, dpi: 250 };
});

describe("JSON Schema sent to providers", () => {
  it("is closed, fully required and free of keywords the provider rejects", () => {
    const schema = sanitizeJsonSchema(zodToJsonSchema(albaranExtractionSchema), {
      dropKeywords: ["minimum", "maximum", "minLength", "maxLength", "pattern"],
      allowedFormats: ["date"],
      closeObjects: true,
    });
    const keywords = collectKeywords(schema);
    for (const rejected of ["$schema", "minimum", "maximum", "minLength", "maxLength", "pattern"]) {
      expect(keywords.has(rejected)).toBe(false);
    }
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(Object.keys(schema.properties as object));
  });
});

describe("schema routing and answer parsing", () => {
  it("counts union parameters the way the Claude API limits them", () => {
    expect(countUnionParameters({ type: "object", properties: { a: { anyOf: [{ type: "string" }, { type: "null" }] } } })).toBe(1);
    expect(countUnionParameters({ type: ["string", "null"] })).toBe(1);
    // The albarán schema is far over the limit of 16, so it travels in the prompt.
    expect(countUnionParameters(zodToJsonSchema(albaranExtractionSchema))).toBeGreaterThan(16);
  });

  it("finds the JSON object inside fenced or chatty answers", () => {
    expect(jsonFromAnswer('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(jsonFromAnswer('Aquí está: {"a":{"b":2}} fin')).toBe('{"a":{"b":2}}');
    expect(jsonFromAnswer('  {"a":1}  ')).toBe('{"a":1}');
  });
});

describe("LlmExtractor", () => {
  it("returns a validated, finalized extraction with usage and cost", async () => {
    const provider = new FakeProvider([{ text: JSON.stringify(albaran()) }]);
    const result = await new LlmExtractor(PROFILE, provider).extract({ docType: "albaran", pages: [page] }, CTX);

    expect(result.data.supplierTaxId.value).toBe("B12345674");
    expect(result.meta).toMatchObject({
      extractorProfile: "test-llm",
      provider: "anthropic",
      model: "test-model",
      promptVersion: "albaran-v1",
      schemaVersion: "albaran-v1",
      tokensIn: 1000,
      tokensOut: 500,
      pagesProcessed: 1,
      estimatedCost: "0.014000",
      costCurrency: "USD",
      attempts: 1,
    });

    // The page was fitted to the provider's limits before sending.
    const image = provider.requests[0].content.find((part) => part.type === "image");
    const size = await sharp((image as { data: Buffer }).data).metadata();
    expect(Math.max(size.width!, size.height!)).toBeLessThanOrEqual(1000);
    expect(size.width! * size.height!).toBeLessThanOrEqual(500_000);
    expect(provider.requests[0].system).toContain(OWN_TAX_ID);
  });

  it("retries once with the validation errors, then succeeds", async () => {
    const invalid = { ...albaran(), issueDate: field("27/05/2026") };
    const provider = new FakeProvider([{ text: JSON.stringify(invalid) }, { text: JSON.stringify(albaran()) }]);
    const result = await new LlmExtractor(PROFILE, provider).extract({ docType: "albaran", pages: [page] }, CTX);

    expect(result.meta.attempts).toBe(2);
    expect(result.meta.tokensIn).toBe(2000);
    const retryText = provider.requests[1].content[0];
    expect(retryText.type === "text" && retryText.text).toContain("issueDate.value");
  });

  it("gives up after the retry with invalid_output, keeping the tokens spent", async () => {
    const provider = new FakeProvider([{ text: "not json" }, { text: "{}" }]);
    const error = await new LlmExtractor(PROFILE, provider)
      .extract({ docType: "albaran", pages: [page] }, CTX)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ExtractionError);
    expect((error as ExtractionError).code).toBe("invalid_output");
    expect((error as ExtractionError).meta?.tokensIn).toBe(2000);
  });

  it("maps refusals, truncation and provider failures to extraction errors", async () => {
    const run = (reply: Reply) =>
      new LlmExtractor(PROFILE, new FakeProvider([reply]))
        .extract({ docType: "albaran", pages: [page] }, CTX)
        .catch((caught: ExtractionError) => caught);

    expect(await run({ stopReason: "refusal" })).toMatchObject({ code: "refusal", retryable: false });
    expect(await run({ stopReason: "max_tokens" })).toMatchObject({ code: "truncated", retryable: false });
    expect(await run(new ProviderError("rate_limited", "slow down", 429))).toMatchObject({ code: "rate_limited", retryable: true });
    expect(await run(new ProviderError("auth", "bad key", 401))).toMatchObject({ code: "configuration", retryable: false });
  });

  it("rejects documents with no pages or more pages than the provider accepts", async () => {
    const extractor = new LlmExtractor(PROFILE, new FakeProvider([]));
    await expect(extractor.extract({ docType: "albaran", pages: [] }, CTX)).rejects.toMatchObject({ code: "unsupported_input" });
    const tooMany = Array.from({ length: 6 }, (_, index) => ({ ...page, pageNumber: index + 1 }));
    await expect(extractor.extract({ docType: "albaran", pages: tooMany }, CTX)).rejects.toMatchObject({ code: "unsupported_input" });
  });
});
