/**
 * Runs the validation rules on a reviewer's working copy. The rules are the
 * same ones every extraction goes through (finalizeAlbaran); the only
 * difference is that values typed by a person are checked but never altered.
 */
import { consensusIssues, type ConsensusComparison } from "@/lib/consensus/merge";
import { finalizeAlbaran, type FinalizeContext } from "@/lib/extraction/albaran/finalize";
import type { IssueCode, ValidationIssue } from "@/lib/extraction/issues";
import type { AlbaranExtraction } from "@/lib/extraction/schema/albaran";
import { editedCells, editedPaths, originalLineIndex, type ReviewedAlbaran } from "./reviewed";

/**
 * Notes about what the rules changed when the document was extracted. They
 * are kept for the reviewer until a person edits the field they refer to.
 */
const CARRIED_CODES: ReadonlySet<IssueCode> = new Set(["order_number_moved_to_requester", "supplier_is_own_company", "consensus_unavailable"]);

export interface ReviewResult {
  reviewed: ReviewedAlbaran;
  /** Paths use positions in the working copy: "lines.3.quantity". */
  issues: ValidationIssue[];
  overallConfidence: number;
}

/** Paths typed by a person, in the form the rules use ("lines.2" for a whole line). */
function humanPaths(original: AlbaranExtraction, reviewed: ReviewedAlbaran): Set<string> {
  const paths = new Set(editedPaths(original, reviewed).filter((path) => !path.startsWith("lines[")));
  reviewed.lines.forEach((line, index) => {
    if (originalLineIndex(line.key) === null || editedCells(original, line).length > 0) paths.add(`lines.${index}`);
  });
  return paths;
}

export function reviewAlbaran(
  original: AlbaranExtraction,
  originalIssues: readonly ValidationIssue[],
  reviewed: ReviewedAlbaran,
  ctx: Omit<FinalizeContext, "humanPaths">,
  /** How a second extractor's reading compares, when the extraction is a consensus. */
  consensus: ConsensusComparison | null = null,
): ReviewResult {
  const human = humanPaths(original, reviewed);
  // finalizeAlbaran works on a deep copy, so line keys come through untouched.
  const result = finalizeAlbaran(reviewed, { ...ctx, humanPaths: human });

  const carried = originalIssues.filter(
    (issue) =>
      CARRIED_CODES.has(issue.code) &&
      issue.severity !== "error" &&
      !human.has(issue.path) &&
      !result.issues.some((current) => current.code === issue.code && current.path === issue.path),
  );
  const checked = result.data as ReviewedAlbaran;
  // Differences between the two extractors stay open until a person edits the value.
  const disputed = consensus ? consensusIssues(consensus, checked, new Set(editedPaths(original, checked))) : [];
  return {
    reviewed: checked,
    issues: [...result.issues, ...disputed, ...carried],
    overallConfidence: result.overallConfidence,
  };
}

/** A value typed by a person that the rules refuse outright (Acme as its own supplier). */
export function refusedEdit(issues: readonly ValidationIssue[]): ValidationIssue | null {
  return issues.find((issue) => issue.code === "supplier_is_own_company" && issue.severity === "error") ?? null;
}

/** Issues that stop a document from being validated unless the reviewer gives a reason. */
export function blockingIssues(issues: readonly ValidationIssue[]): ValidationIssue[] {
  return issues.filter((issue) => issue.severity === "error");
}

/**
 * The same issues with line positions replaced by line keys
 * ("lines.3.quantity" → "lines[o3].quantity"), so the screen can attach each
 * one to its row whatever has been added or removed.
 */
export function keyedIssues(issues: readonly ValidationIssue[], reviewed: ReviewedAlbaran): ValidationIssue[] {
  return issues.map((issue) => {
    const match = /^lines\.(\d+)(\..+)?$/.exec(issue.path);
    const line = match ? reviewed.lines[Number(match[1])] : undefined;
    return line ? { ...issue, path: `lines[${line.key}]${match?.[2] ?? ""}` } : issue;
  });
}
