/**
 * Builds the extractor and the page analyzer a profile describes. Callers
 * resolve the profile first (resolveExtractor), which is where the data
 * residency policy is enforced.
 */
import type { ExtractorProfile } from "@/lib/config/settings";
import { createLlmProvider } from "@/lib/extraction/llm/factory";
import { LlmExtractor } from "@/lib/extraction/llm/llm-extractor";
import { ExtractionError, type Extractor } from "@/lib/extraction/types";
import { LlmPageAnalyzer, type PageAnalyzer } from "@/lib/preprocess/analyzer";

export function createExtractor(profile: ExtractorProfile): Extractor {
  switch (profile.kind) {
    case "llm":
      return new LlmExtractor(profile, createLlmProvider(profile.llm!));
    case "two_stage":
    case "llamaparse":
      // Arrive in a later build step (local pipelines and LlamaParse Extract).
      throw new ExtractionError("configuration", `Extractors of kind "${profile.kind}" are not available yet`, false);
  }
}

/** Page analysis needs a vision model, so only LLM profiles can do it. */
export function createPageAnalyzer(profile: ExtractorProfile): PageAnalyzer {
  if (profile.kind !== "llm" || !profile.llm) {
    throw new ExtractionError("configuration", `Profile "${profile.id}" cannot analyze pages: it is not an LLM profile`, false);
  }
  return new LlmPageAnalyzer(profile, createLlmProvider(profile.llm));
}
