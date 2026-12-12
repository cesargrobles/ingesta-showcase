/**
 * Resolves which extractor profiles exist and which ones may run.
 *
 * This is the single place where the data-residency policy is enforced, so a
 * local-only or EU-only deployment is a configuration change:
 *   allowed = settings.extraction.allowedDataResidency ∩ env ALLOWED_DATA_RESIDENCY
 */
import type { DataResidency } from "@/lib/domain/document";
import { getApiKey, type ServerEnv } from "@/lib/config/env";
import type { AppSettings, ExtractorProfile, LlmEndpoint } from "@/lib/config/settings";

/** Id of the profile built from the LLM_* env vars. */
export const ENV_PROFILE_ID = "env-default";

export type ExtractorPolicyCode = "not_found" | "disabled" | "residency_not_allowed" | "missing_api_key";

export class ExtractorPolicyError extends Error {
  constructor(
    readonly code: ExtractorPolicyCode,
    readonly profileId: string,
    detail?: string,
  ) {
    super(`Extractor "${profileId}" cannot run: ${code}${detail ? ` (${detail})` : ""}`);
    this.name = "ExtractorPolicyError";
  }
}

type LlmEnv = Pick<
  ServerEnv,
  | "LLM_PROVIDER"
  | "LLM_MODEL"
  | "LLM_BASE_URL"
  | "LLM_API_KEY_ENV"
  | "LLM_DATA_RESIDENCY"
  | "LLM_TEMPERATURE"
  | "LLM_MAX_OUTPUT_TOKENS"
  | "LLM_TIMEOUT_MS"
  | "LLM_REASONING_EFFORT"
  | "LLM_PRICE_INPUT_PER_MTOK"
  | "LLM_PRICE_OUTPUT_PER_MTOK"
  | "LLM_PRICE_CURRENCY"
>;
type PolicyEnv = Pick<ServerEnv, "ALLOWED_DATA_RESIDENCY">;

/** The profile described by the LLM_* env vars, or null when they are not set. */
export function envExtractorProfile(env: LlmEnv): ExtractorProfile | null {
  if (!env.LLM_PROVIDER || !env.LLM_MODEL) return null;
  return {
    id: ENV_PROFILE_ID,
    label: `${env.LLM_PROVIDER} · ${env.LLM_MODEL}`,
    kind: "llm",
    enabled: true,
    // Unknown location is treated as the most restricted one.
    dataResidency: env.LLM_DATA_RESIDENCY ?? "non_eu",
    llm: {
      provider: env.LLM_PROVIDER,
      model: env.LLM_MODEL,
      baseUrl: env.LLM_BASE_URL,
      apiKeyEnv: env.LLM_API_KEY_ENV,
      temperature: env.LLM_TEMPERATURE,
      maxOutputTokens: env.LLM_MAX_OUTPUT_TOKENS,
      timeoutMs: env.LLM_TIMEOUT_MS ?? 120_000,
      reasoningEffort: env.LLM_REASONING_EFFORT,
    },
    pricing: {
      currency: env.LLM_PRICE_CURRENCY ?? "USD",
      inputPerMillionTokens: env.LLM_PRICE_INPUT_PER_MTOK,
      outputPerMillionTokens: env.LLM_PRICE_OUTPUT_PER_MTOK,
    },
  };
}

/** All profiles: the ones from settings plus the env one (settings win on id clash). */
export function listExtractorProfiles(settings: AppSettings, env: LlmEnv): ExtractorProfile[] {
  const fromEnv = envExtractorProfile(env);
  const profiles = [...settings.extractors];
  if (fromEnv && !profiles.some((profile) => profile.id === fromEnv.id)) profiles.push(fromEnv);
  return profiles;
}

export function allowedResidencies(settings: AppSettings, env: PolicyEnv): DataResidency[] {
  const cap = env.ALLOWED_DATA_RESIDENCY;
  return settings.extraction.allowedDataResidency.filter((residency) => !cap || cap.includes(residency));
}

function endpoints(profile: ExtractorProfile): LlmEndpoint[] {
  return [profile.llm, profile.transcriber].filter((endpoint): endpoint is LlmEndpoint => Boolean(endpoint));
}

/** Names of the API key env vars a profile needs. */
export function requiredApiKeyEnvs(profile: ExtractorProfile): string[] {
  const names = endpoints(profile).map((endpoint) => endpoint.apiKeyEnv);
  if (profile.kind === "llamaparse") names.push(profile.llamaparse?.apiKeyEnv);
  return [...new Set(names.filter((name): name is string => Boolean(name)))];
}

/** Why a profile cannot run right now, or null when it can. */
export function extractorBlocker(
  profile: ExtractorProfile,
  settings: AppSettings,
  env: PolicyEnv,
  readKey: (envName: string) => string | null = getApiKey,
): { code: ExtractorPolicyCode; detail?: string } | null {
  if (!profile.enabled) return { code: "disabled" };
  if (!allowedResidencies(settings, env).includes(profile.dataResidency)) {
    return { code: "residency_not_allowed", detail: profile.dataResidency };
  }
  const missing = requiredApiKeyEnvs(profile).filter((name) => !readKey(name));
  if (missing.length > 0) return { code: "missing_api_key", detail: missing.join(", ") };
  return null;
}

/** Returns a profile that is allowed to run, or throws ExtractorPolicyError. */
export function resolveExtractor(
  id: string,
  settings: AppSettings,
  env: LlmEnv & PolicyEnv,
  readKey: (envName: string) => string | null = getApiKey,
): ExtractorProfile {
  const profile = listExtractorProfiles(settings, env).find((candidate) => candidate.id === id);
  if (!profile) throw new ExtractorPolicyError("not_found", id);
  const blocker = extractorBlocker(profile, settings, env, readKey);
  if (blocker) throw new ExtractorPolicyError(blocker.code, id, blocker.detail);
  return profile;
}

/** Ids to use when a batch does not choose extractors itself. */
export function defaultExtractorIds(
  settings: AppSettings,
  env: LlmEnv,
): { primary: string | null; secondary: string | null } {
  const primary = settings.extraction.defaultExtractor ?? envExtractorProfile(env)?.id ?? null;
  const secondary = settings.extraction.consensusEnabled ? settings.extraction.secondaryExtractor : null;
  return { primary, secondary };
}
