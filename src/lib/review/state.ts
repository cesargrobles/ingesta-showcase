/**
 * The state of a review as the screen sees it: the working copy, its issues
 * and what a person has changed. Computed the same way when the page loads
 * and after every save.
 */
import type { AppSettings } from "@/lib/config/settings";
import { parseConsensusReport, type ConsensusComparison } from "@/lib/consensus/merge";
import type { GoldSplit } from "@/lib/domain/document";
import type { ValidationIssue } from "@/lib/extraction/issues";
import { albaranExtractionSchema, type AlbaranExtraction } from "@/lib/extraction/schema/albaran";
import { editedPaths, removedLineCount, toReviewed, type ReviewedAlbaran } from "./reviewed";
import { keyedIssues, reviewAlbaran } from "./validate";

export interface ReviewState {
  /** Number of saves so far; a save names the revision it started from. */
  revision: number;
  reviewed: ReviewedAlbaran;
  /** Line issues carry line keys: "lines[o3].quantity". */
  issues: ValidationIssue[];
  edited: string[];
  removedLines: number;
  overallConfidence: number;
}

/** What the validation rules need besides the document itself. */
export interface RuleContext {
  settings: Pick<AppSettings, "patterns" | "validation">;
  ownTaxIds: readonly string[];
  /** YYYY-MM-DD */
  today: string;
}

/** Issues as stored in `extractions.validation_results`. */
export function storedIssues(value: unknown): ValidationIssue[] {
  return Array.isArray(value) ? (value as ValidationIssue[]) : [];
}

/** Builds the state for a working copy, with its issues recomputed from the current rules. */
export function buildReviewState(
  original: AlbaranExtraction,
  originalIssues: readonly ValidationIssue[],
  reviewed: ReviewedAlbaran,
  revision: number,
  rules: RuleContext,
  consensus: ConsensusComparison | null = null,
): ReviewState & { storedIssues: ValidationIssue[] } {
  const result = reviewAlbaran(original, originalIssues, reviewed, rules, consensus);
  return {
    revision,
    reviewed: result.reviewed,
    issues: keyedIssues(result.issues, result.reviewed),
    storedIssues: result.issues,
    edited: editedPaths(original, result.reviewed),
    removedLines: removedLineCount(original, result.reviewed),
    overallConfidence: result.overallConfidence,
  };
}

/** The state of an extraction row as stored. */
export function reviewStateOfRow(
  row: { data: unknown; reviewed_data: unknown; validation_results: unknown; review_revision: number; consensus?: unknown },
  rules: RuleContext,
): ReviewState & { original: AlbaranExtraction } {
  const original = albaranExtractionSchema.parse(row.data);
  const state = buildReviewState(
    original,
    storedIssues(row.validation_results),
    toReviewed(row.reviewed_data),
    row.review_revision,
    rules,
    parseConsensusReport(row.consensus),
  );
  return {
    original,
    revision: state.revision,
    reviewed: state.reviewed,
    issues: state.issues,
    edited: state.edited,
    removedLines: state.removedLines,
    overallConfidence: state.overallConfidence,
  };
}

/** Split for a document that joins the gold set: the most recent months are the test set. */
export function suggestSplit(documentDate: string | null, testSplitFrom: string | null): GoldSplit | null {
  if (!documentDate || !testSplitFrom) return null;
  return documentDate >= testSplitFrom ? "test" : "dev";
}
