/**
 * Application settings: one validated JSON document stored in `app_settings`.
 * Everything that an administrator can tune lives here, so nothing below is
 * hard-coded elsewhere. In particular no model name appears in code: models are
 * named only inside extractor profiles (here) or in env vars.
 *
 * Secrets never live in settings. A profile stores the NAME of the env var
 * that holds its API key, and that name must match API_KEY_ENV_PATTERN so a
 * profile can never point at an unrelated secret.
 */
import { z } from "zod";
import { DATA_RESIDENCIES } from "@/lib/domain/document";

export const LLM_PROVIDERS = ["anthropic", "openai_compatible", "gemini"] as const;
export type LlmProviderId = (typeof LLM_PROVIDERS)[number];

export const REASONING_EFFORTS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/**
 * What reads the words of each page and their positions, used to point at the
 * place a value was read from. "tesseract" is local OCR: nothing leaves the
 * machine. "none" turns the feature off.
 */
export const WORD_READERS = ["none", "tesseract"] as const;
export type WordReaderId = (typeof WORD_READERS)[number];

export const EXTRACTOR_KINDS = ["llm", "two_stage", "llamaparse"] as const;
export type ExtractorKind = (typeof EXTRACTOR_KINDS)[number];

/** Only env vars named like FOO_API_KEY can be referenced from a profile. */
export const API_KEY_ENV_PATTERN = /^[A-Z][A-Z0-9_]*_API_KEY$/;

const decimalString = z
  .string()
  .regex(/^\d+(\.\d+)?$/, "Must be a non-negative decimal number written with a dot");

const apiKeyEnv = z.string().regex(API_KEY_ENV_PATTERN, "Must be the name of an env var ending in _API_KEY");

const regexSource = z
  .string()
  .min(1)
  .max(200)
  .refine((source) => {
    try {
      new RegExp(source);
      return true;
    } catch {
      return false;
    }
  }, "Must be a valid regular expression");

/** How to reach one model. Used by LLM extractors and by both halves of a two-stage one. */
export const llmEndpointSchema = z.object({
  provider: z.enum(LLM_PROVIDERS),
  model: z.string().min(1),
  /** Required for self-hosted or proxy endpoints (vLLM, Ollama, Azure, OpenRouter…). */
  baseUrl: z.url().optional(),
  /** Omit for local endpoints that need no key. */
  apiKeyEnv: apiKeyEnv.optional(),
  /**
   * Sent only when set, and only to providers that accept it. Some current
   * APIs reject sampling parameters outright, so there is no default.
   */
  temperature: z.number().min(0).max(2).optional(),
  maxOutputTokens: z.number().int().positive().optional(),
  timeoutMs: z.number().int().positive().default(120_000),
  /** Passed to providers that expose a reasoning or effort level; each adapter maps it. */
  reasoningEffort: z.enum(REASONING_EFFORTS).optional(),
  /** Override the adapter's default image limits for models that accept less (or more). */
  maxImageLongEdgePx: z.number().int().min(256).max(10_000).optional(),
  maxImagePixels: z.number().int().min(65_536).max(50_000_000).optional(),
});
export type LlmEndpoint = z.infer<typeof llmEndpointSchema>;

/** Prices are decimal strings so cost estimates never go through floats. */
export const pricingSchema = z.object({
  currency: z.enum(["USD", "EUR"]).default("USD"),
  inputPerMillionTokens: decimalString.optional(),
  outputPerMillionTokens: decimalString.optional(),
  perPage: decimalString.optional(),
});
export type Pricing = z.infer<typeof pricingSchema>;

/**
 * A named way of extracting a document.
 *   llm         page images (or PDF/text) → one model → JSON
 *   two_stage   page images → transcriber model → text → llm → JSON
 *   llamaparse  LlamaParse Extract (managed parser)
 */
export const extractorProfileSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, "Lowercase letters, digits, - and _ (max 40)"),
    label: z.string().min(1).max(80),
    kind: z.enum(EXTRACTOR_KINDS),
    enabled: z.boolean().default(true),
    /** Where the document content is processed. Checked against the residency policy. */
    dataResidency: z.enum(DATA_RESIDENCIES),
    llm: llmEndpointSchema.optional(),
    transcriber: llmEndpointSchema.optional(),
    llamaparse: z
      .object({
        tier: z.string().min(1),
        apiKeyEnv,
        baseUrl: z.url().optional(),
      })
      .optional(),
    pricing: pricingSchema.prefault({}),
  })
  .superRefine((profile, ctx) => {
    const require = (key: "llm" | "transcriber" | "llamaparse") => {
      if (!profile[key]) {
        ctx.addIssue({ code: "custom", path: [key], message: `Required when kind is "${profile.kind}"` });
      }
    };
    if (profile.kind === "llm") require("llm");
    if (profile.kind === "two_stage") {
      require("llm");
      require("transcriber");
    }
    if (profile.kind === "llamaparse") require("llamaparse");
  });
export type ExtractorProfile = z.infer<typeof extractorProfileSchema>;

export const appSettingsSchema = z
  .object({
    extraction: z
      .object({
        /** Extractor profile id used when a batch does not choose one. */
        defaultExtractor: z.string().nullable().default(null),
        /** Run a second extractor and compare field by field. */
        consensusEnabled: z.boolean().default(false),
        secondaryExtractor: z.string().nullable().default(null),
        /** Extractors outside this list are refused. Env can narrow it further. */
        allowedDataResidency: z
          .array(z.enum(DATA_RESIDENCIES))
          .min(1)
          .default([...DATA_RESIDENCIES]),
      })
      .prefault({}),
    extractors: z.array(extractorProfileSchema).default([]),
    preprocess: z
      .object({
        /** Resolution for rendering scanned pages before extraction. */
        renderDpi: z.number().int().min(150).max(400).default(250),
        /** Pages scoring below this are sent to "Ilegible – reescanear". */
        legibilityThreshold: z.number().min(0).max(1).default(0.5),
        /** Split a PDF that contains several albaranes into separate documents. */
        splitMultipleDocuments: z.boolean().default(true),
        /** Turn pages scanned sideways or upside down before extraction. */
        fixRotation: z.boolean().default(true),
        /** Extractor profile (kind "llm") that inspects pages; null uses the default extractor. */
        analyzer: z.string().nullable().default(null),
        /** Pages are downscaled to this long edge for inspection, which needs less detail than extraction. */
        analysisLongEdgePx: z.number().int().min(600).max(2576).default(1600),
        /** Reads word positions so the review screen can mark where each value is on the page. */
        wordReader: z.enum(WORD_READERS).default("tesseract"),
      })
      .prefault({}),
    confidence: z
      .object({
        high: z.number().min(0).max(1).default(0.9),
        medium: z.number().min(0).max(1).default(0.7),
      })
      .prefault({}),
    validation: z
      .object({
        /** Allowed difference, in currency units, when totals are cross-checked. */
        amountTolerance: decimalString.default("0.02"),
        validVatRates: z.array(z.number().min(0).max(100)).default([21, 10, 4, 0]),
        extraVatRates: z.array(z.number().min(0).max(100)).default([]),
        maxDocumentAgeYears: z.number().int().min(1).max(50).default(5),
      })
      .prefault({}),
    patterns: z
      .object({
        /** Acme purchase order number, e.g. P26/000120. Not confirmed yet, so configurable. */
        orderNumber: regexSource.default("^P\\d{2}/\\d{6}$"),
        /** Obra / work site code, e.g. 23/001-01. */
        obra: regexSource.default("^\\d{2}/\\d{3}-\\d{2}$"),
      })
      .prefault({}),
    gold: z
      .object({
        /** Documents dated on or after this day default to the test split. */
        testSplitFrom: z.iso.date().nullable().default("2026-08-01"),
      })
      .prefault({}),
  })
  .superRefine((settings, ctx) => {
    if (settings.confidence.high <= settings.confidence.medium) {
      ctx.addIssue({
        code: "custom",
        path: ["confidence", "high"],
        message: "The high threshold must be greater than the medium threshold",
      });
    }

    const ids = new Set<string>();
    settings.extractors.forEach((profile, index) => {
      if (ids.has(profile.id)) {
        ctx.addIssue({ code: "custom", path: ["extractors", index, "id"], message: "Duplicate extractor id" });
      }
      ids.add(profile.id);
    });

    const { consensusEnabled, defaultExtractor, secondaryExtractor } = settings.extraction;
    if (consensusEnabled && !secondaryExtractor) {
      ctx.addIssue({
        code: "custom",
        path: ["extraction", "secondaryExtractor"],
        message: "Consensus mode needs a second extractor",
      });
    }
    if (secondaryExtractor && secondaryExtractor === defaultExtractor) {
      ctx.addIssue({
        code: "custom",
        path: ["extraction", "secondaryExtractor"],
        message: "The second extractor must differ from the default one",
      });
    }
  });

export type AppSettings = z.infer<typeof appSettingsSchema>;
/** What may be stored: every field optional, defaults are applied on read. */
export type AppSettingsInput = z.input<typeof appSettingsSchema>;

export const DEFAULT_SETTINGS: AppSettings = appSettingsSchema.parse({});
