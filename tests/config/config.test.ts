import { describe, expect, it } from "vitest";
import { EnvError, getApiKey, parseServerEnv } from "@/lib/config/env";
import {
  ENV_PROFILE_ID,
  ExtractorPolicyError,
  allowedResidencies,
  defaultExtractorIds,
  extractorBlocker,
  listExtractorProfiles,
  resolveExtractor,
} from "@/lib/config/extractors";
import { DEFAULT_SETTINGS, appSettingsSchema, type AppSettingsInput } from "@/lib/config/settings";
import { InvalidSettingsError, parseSettings } from "@/lib/config/settings-store";

const BASE_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "publishable",
  SUPABASE_SECRET_KEY: "secret-value-that-must-not-leak",
};

const noKeys = (): string | null => null;
const allKeys = (): string | null => "key";

describe("server env", () => {
  it("accepts the minimum and applies defaults", () => {
    const env = parseServerEnv(BASE_ENV);
    expect(env.SIGNED_URL_TTL_SECONDS).toBe(300);
    expect(env.ALLOWED_DATA_RESIDENCY).toBeUndefined();
    expect(env.LLM_PROVIDER).toBeUndefined();
  });

  it("treats blank values as not set", () => {
    const env = parseServerEnv({
      ...BASE_ENV,
      SIGNED_URL_TTL_SECONDS: "",
      ALLOWED_DATA_RESIDENCY: "  ",
      LLM_PROVIDER: "",
      LLM_MODEL: "",
      LLM_BASE_URL: "",
    });
    expect(env.SIGNED_URL_TTL_SECONDS).toBe(300);
    expect(env.ALLOWED_DATA_RESIDENCY).toBeUndefined();
    expect(env.LLM_BASE_URL).toBeUndefined();
  });

  it("names the missing variables and never prints values", () => {
    let message = "";
    try {
      parseServerEnv({ ...BASE_ENV, NEXT_PUBLIC_SUPABASE_URL: "not a url", SUPABASE_SECRET_KEY: "" });
    } catch (error) {
      expect(error).toBeInstanceOf(EnvError);
      message = (error as Error).message;
    }
    expect(message).toContain("NEXT_PUBLIC_SUPABASE_URL");
    expect(message).toContain("SUPABASE_SECRET_KEY");
    expect(message).not.toContain("secret-value-that-must-not-leak");
    expect(message).not.toContain("not a url");
  });

  it("parses the residency cap and rejects unknown values", () => {
    expect(parseServerEnv({ ...BASE_ENV, ALLOWED_DATA_RESIDENCY: "local, eu,local" }).ALLOWED_DATA_RESIDENCY).toEqual([
      "local",
      "eu",
    ]);
    expect(() => parseServerEnv({ ...BASE_ENV, ALLOWED_DATA_RESIDENCY: "local,mars" })).toThrow(EnvError);
  });

  it("requires LLM_PROVIDER and LLM_MODEL together", () => {
    expect(() => parseServerEnv({ ...BASE_ENV, LLM_PROVIDER: "anthropic" })).toThrow(/LLM_MODEL/);
    expect(() => parseServerEnv({ ...BASE_ENV, LLM_MODEL: "some-model" })).toThrow(/LLM_PROVIDER/);
    expect(parseServerEnv({ ...BASE_ENV, LLM_PROVIDER: "gemini", LLM_MODEL: "some-model" }).LLM_MODEL).toBe(
      "some-model",
    );
  });

  it("only lets profiles point at variables named *_API_KEY", () => {
    expect(() => parseServerEnv({ ...BASE_ENV, LLM_PROVIDER: "anthropic", LLM_MODEL: "m", LLM_API_KEY_ENV: "SUPABASE_SECRET_KEY" })).toThrow(
      EnvError,
    );
    expect(() => getApiKey("SUPABASE_SECRET_KEY")).toThrow();
    expect(() => getApiKey("PATH")).toThrow();
    expect(getApiKey("INGESTA_TEST_UNSET_API_KEY")).toBeNull();
  });
});

describe("app settings", () => {
  it("fills every default from an empty object", () => {
    expect(DEFAULT_SETTINGS.confidence).toEqual({ high: 0.9, medium: 0.7 });
    expect(DEFAULT_SETTINGS.validation.validVatRates).toEqual([21, 10, 4, 0]);
    expect(DEFAULT_SETTINGS.validation.amountTolerance).toBe("0.02");
    expect(DEFAULT_SETTINGS.preprocess.renderDpi).toBe(250);
    expect(DEFAULT_SETTINGS.extraction.allowedDataResidency).toEqual(["local", "eu", "non_eu"]);
    expect(DEFAULT_SETTINGS.extractors).toEqual([]);
    expect(DEFAULT_SETTINGS.gold.testSplitFrom).toBe("2026-08-01");
  });

  it("ships patterns that match the known Acme formats", () => {
    const order = new RegExp(DEFAULT_SETTINGS.patterns.orderNumber);
    expect(order.test("P26/000120")).toBe(true);
    expect(order.test("HUGO MENENDEZ")).toBe(false);
    expect(new RegExp(DEFAULT_SETTINGS.patterns.obra).test("23/001-01")).toBe(true);
  });

  it("keeps partial input and fills the rest", () => {
    const settings = parseSettings({ confidence: { high: 0.95 }, preprocess: { renderDpi: 300 } });
    expect(settings.confidence).toEqual({ high: 0.95, medium: 0.7 });
    expect(settings.preprocess).toMatchObject({ renderDpi: 300, splitMultipleDocuments: true });
  });

  it("survives a round trip through JSON", () => {
    const stored = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    expect(parseSettings(stored)).toEqual(DEFAULT_SETTINGS);
  });

  it("rejects inconsistent thresholds, bad patterns and float-looking tolerances", () => {
    expect(() => parseSettings({ confidence: { high: 0.6, medium: 0.7 } })).toThrow(InvalidSettingsError);
    expect(() => parseSettings({ patterns: { orderNumber: "([" } })).toThrow(/patterns.orderNumber/);
    expect(() => parseSettings({ validation: { amountTolerance: "0,02" } })).toThrow(/amountTolerance/);
    expect(() => parseSettings({ validation: { amountTolerance: 0.02 } })).toThrow(/amountTolerance/);
    expect(() => parseSettings({ preprocess: { renderDpi: 72 } })).toThrow(/renderDpi/);
  });

  it("validates extractor profiles", () => {
    const llm = { provider: "gemini", model: "some-model", apiKeyEnv: "GEMINI_API_KEY" } as const;
    const ok = appSettingsSchema.safeParse({
      extractors: [{ id: "base", label: "Base", kind: "llm", dataResidency: "non_eu", llm }],
    } satisfies AppSettingsInput);
    expect(ok.success).toBe(true);

    // A profile cannot reference an arbitrary secret.
    expect(() =>
      parseSettings({
        extractors: [
          { id: "x", label: "X", kind: "llm", dataResidency: "eu", llm: { ...llm, apiKeyEnv: "SUPABASE_SECRET_KEY" } },
        ],
      }),
    ).toThrow(/apiKeyEnv/);
    // Each kind needs its own block.
    expect(() => parseSettings({ extractors: [{ id: "x", label: "X", kind: "llm", dataResidency: "eu" }] })).toThrow(
      /extractors.0.llm/,
    );
    expect(() =>
      parseSettings({ extractors: [{ id: "x", label: "X", kind: "two_stage", dataResidency: "local", llm }] }),
    ).toThrow(/extractors.0.transcriber/);
    // Ids are unique.
    expect(() =>
      parseSettings({
        extractors: [
          { id: "a", label: "A", kind: "llm", dataResidency: "eu", llm },
          { id: "a", label: "A2", kind: "llm", dataResidency: "eu", llm },
        ],
      }),
    ).toThrow(/Duplicate extractor id/);
  });

  it("requires a different second extractor for consensus", () => {
    expect(() => parseSettings({ extraction: { consensusEnabled: true } })).toThrow(/secondaryExtractor/);
    expect(() =>
      parseSettings({ extraction: { defaultExtractor: "a", secondaryExtractor: "a", consensusEnabled: true } }),
    ).toThrow(/must differ/);
  });
});

describe("extractor policy", () => {
  const settings = parseSettings({
    extraction: { defaultExtractor: "cloud", secondaryExtractor: "local-vlm", consensusEnabled: true },
    extractors: [
      {
        id: "cloud",
        label: "Cloud VLM",
        kind: "llm",
        dataResidency: "non_eu",
        llm: { provider: "gemini", model: "some-model", apiKeyEnv: "GEMINI_API_KEY" },
      },
      {
        id: "local-vlm",
        label: "Local VLM",
        kind: "llm",
        dataResidency: "local",
        llm: { provider: "openai_compatible", model: "some-local-model", baseUrl: "http://gpu-box:8000/v1" },
      },
      {
        id: "off",
        label: "Disabled",
        kind: "llamaparse",
        enabled: false,
        dataResidency: "eu",
        llamaparse: { tier: "agentic", apiKeyEnv: "LLAMA_CLOUD_API_KEY" },
      },
    ],
  });
  const env = parseServerEnv(BASE_ENV);

  it("lists settings profiles plus the env profile", () => {
    const withEnv = parseServerEnv({
      ...BASE_ENV,
      LLM_PROVIDER: "anthropic",
      LLM_MODEL: "some-model",
      LLM_API_KEY_ENV: "ANTHROPIC_API_KEY",
    });
    const ids = listExtractorProfiles(settings, withEnv).map((profile) => profile.id);
    expect(ids).toEqual(["cloud", "local-vlm", "off", ENV_PROFILE_ID]);
    // Location unknown → treated as the most restricted.
    expect(listExtractorProfiles(settings, withEnv).at(-1)?.dataResidency).toBe("non_eu");
    expect(defaultExtractorIds(DEFAULT_SETTINGS, withEnv)).toEqual({ primary: ENV_PROFILE_ID, secondary: null });
  });

  it("uses the configured defaults", () => {
    expect(defaultExtractorIds(settings, env)).toEqual({ primary: "cloud", secondary: "local-vlm" });
    expect(defaultExtractorIds(DEFAULT_SETTINGS, env)).toEqual({ primary: null, secondary: null });
  });

  it("resolves a runnable profile and explains why others cannot run", () => {
    expect(resolveExtractor("cloud", settings, env, allKeys).id).toBe("cloud");
    expect(resolveExtractor("local-vlm", settings, env, noKeys).id).toBe("local-vlm");

    const code = (id: string, readKey = allKeys, policyEnv = env, policySettings = settings) => {
      try {
        resolveExtractor(id, policySettings, policyEnv, readKey);
        return "ok";
      } catch (error) {
        expect(error).toBeInstanceOf(ExtractorPolicyError);
        return (error as ExtractorPolicyError).code;
      }
    };
    expect(code("nope")).toBe("not_found");
    expect(code("off")).toBe("disabled");
    expect(code("cloud", noKeys)).toBe("missing_api_key");
  });

  it("makes a local-only setup a configuration change", () => {
    // Through env: a hard cap that settings cannot widen.
    const localOnlyEnv = parseServerEnv({ ...BASE_ENV, ALLOWED_DATA_RESIDENCY: "local" });
    expect(allowedResidencies(settings, localOnlyEnv)).toEqual(["local"]);
    expect(() => resolveExtractor("cloud", settings, localOnlyEnv, allKeys)).toThrow(/residency_not_allowed/);
    expect(resolveExtractor("local-vlm", settings, localOnlyEnv, noKeys).id).toBe("local-vlm");

    // Through settings: narrows what env allows.
    const euSettings = parseSettings({ ...settings, extraction: { ...settings.extraction, allowedDataResidency: ["local", "eu"] } });
    expect(allowedResidencies(euSettings, env)).toEqual(["local", "eu"]);
    expect(extractorBlocker(euSettings.extractors[0], euSettings, env, allKeys)).toEqual({
      code: "residency_not_allowed",
      detail: "non_eu",
    });

    // Settings asking for more than env allows gets nothing extra.
    expect(allowedResidencies(settings, parseServerEnv({ ...BASE_ENV, ALLOWED_DATA_RESIDENCY: "eu" }))).toEqual(["eu"]);
  });
});
