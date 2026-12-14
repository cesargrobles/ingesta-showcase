/**
 * Builds the provider adapter an LLM endpoint asks for. Keys are read here,
 * by env var name, and never leave the server process.
 */
import { getApiKey } from "@/lib/config/env";
import type { LlmEndpoint } from "@/lib/config/settings";
import { ExtractionError } from "@/lib/extraction/types";
import { AnthropicProvider } from "./anthropic";
import { GeminiProvider } from "./gemini";
import type { LlmProvider } from "./provider";

export function createLlmProvider(
  endpoint: LlmEndpoint,
  readKey: (envName: string) => string | null = getApiKey,
): LlmProvider {
  const key = endpoint.apiKeyEnv ? readKey(endpoint.apiKeyEnv) : null;

  switch (endpoint.provider) {
    case "anthropic":
      if (!key) throw new ExtractionError("configuration", `Missing API key in ${endpoint.apiKeyEnv ?? "(no apiKeyEnv set)"}`, false);
      return new AnthropicProvider(endpoint, key);
    case "gemini":
      if (!key) throw new ExtractionError("configuration", `Missing API key in ${endpoint.apiKeyEnv ?? "(no apiKeyEnv set)"}`, false);
      return new GeminiProvider(endpoint, key);
    case "openai_compatible":
      // Arrives with the local models step.
      throw new ExtractionError("configuration", `The ${endpoint.provider} adapter is not available yet`, false);
  }
}
