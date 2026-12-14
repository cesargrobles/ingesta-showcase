/**
 * Consensus between two extractions of the same document, made by different
 * extractors. Where they agree the value is trusted more; where they differ
 * the field is marked for a person to decide, with both readings kept.
 *
 * The first extractor's reading is the working value throughout: consensus
 * never invents a third value and never picks the second one by itself.
 * Lines are paired in document order by what they say (article code, then
 * description), so one extractor skipping or splitting a row does not throw
 * every later row out of step.
 */
import { z } from "zod";
import type { ValidationIssue } from "@/lib/extraction/issues";
import {
  ALBARAN_HEADER_FIELDS,
  TRANSPORT_FIELDS,
  albaranLineSchema,
  type AlbaranExtraction,
  type AlbaranHeaderField,
  type AlbaranLine,
} from "@/lib/extraction/schema/albaran";
import type { EvidencedField } from "@/lib/extraction/schema/fields";
import {
  HEADER_FIELD_KIND,
  LINE_CELLS,
  LINE_CELL_KIND,
  TRANSPORT_FIELD_KIND,
  linePath,
  type FieldKind,
  type LineCell,
  type ReviewedAlbaran,
  type TransportField,
} from "@/lib/review/reviewed";
import { normalizeToken, similarity } from "@/lib/text";

/** Confidence a value gets at least when both extractors read the same. */
export const AGREED_CONFIDENCE = 0.95;
/** Confidence a value gets at most when they read different things. */
export const DISPUTED_CONFIDENCE = 0.5;
/** Free text (names, descriptions) counts as the same reading from this similarity up. */
const SAME_TEXT_SIMILARITY = 0.9;
/** Two lines are the same row of the document from this similarity up. */
const SAME_LINE_SIMILARITY = 0.5;

/** Text a person would call the same despite small differences in how it was read. */
const FUZZY_HEADER: ReadonlySet<AlbaranHeaderField> = new Set(["supplierName", "customerName", "requester", "deliveryLocation"]);
const FUZZY_TRANSPORT: ReadonlySet<TransportField> = new Set(["hiredBy", "sender", "consignee", "carrier", "destination", "goodsDescription"]);
const FUZZY_CELLS: ReadonlySet<LineCell> = new Set(["description"]);

const difference = z.object({ primary: z.unknown(), secondary: z.unknown() });
const source = z.object({ extractionId: z.uuid(), label: z.string() });

/** What is stored in `extractions.consensus`. */
export const consensusReportSchema = z.object({
  version: z.literal(1),
  primary: source,
  secondary: source,
  /**
   * Readings that differ, by field path as the review form names it:
   * "supplierName", "subtype", "currency", "readability.status", "transport"
   * (only one has the block), "transport.carrier", "lines[o3].quantity".
   * Lines are named by their position in the first extraction.
   */
  differences: z.record(z.string(), difference),
  /** Lines of the first extraction (0-based) the second one did not read. */
  unmatchedLines: z.array(z.number().int().min(0)),
  /** Lines only the second extraction read. */
  extraLines: z.array(albaranLineSchema),
  /** How many values were compared, and how many of them agreed. */
  compared: z.number().int().min(0),
  agreed: z.number().int().min(0),
});
export type ConsensusReport = z.infer<typeof consensusReportSchema>;
export type ConsensusComparison = Omit<ConsensusReport, "version" | "primary" | "secondary">;

/** Reads a stored report. Null when the extraction is not a consensus or the report is not in the expected shape. */
export function parseConsensusReport(stored: unknown): ConsensusReport | null {
  const parsed = consensusReportSchema.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

/** Key given to a line of the second extraction when a reviewer adds it to the working copy. */
export function extraLineKey(index: number): string {
  return `nextra${String(index).padStart(4, "0")}`;
}

const decimal = (value: string) => (value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value);

/** Whether two readings of a value say the same thing. */
export function sameReading(kind: FieldKind | "unit", fuzzy: boolean, a: unknown, b: unknown): boolean {
  const left = a ?? null;
  const right = b ?? null;
  if (left === null || right === null) return left === right;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    const tokens = (list: unknown[]) => [...new Set(list.map((item) => normalizeToken(String(item))))].sort().join("|");
    return tokens(left) === tokens(right);
  }
  if (typeof left !== "string" || typeof right !== "string") return left === right;
  switch (kind) {
    case "decimal":
    case "money":
      return decimal(left) === decimal(right);
    case "date":
    case "unit":
      return left === right;
    default:
      return normalizeToken(left) === normalizeToken(right) || (fuzzy && similarity(left, right) >= SAME_TEXT_SIMILARITY);
  }
}

/** How likely two lines are the same row of the document, from 0 to 1. */
function lineSimilarity(a: AlbaranLine, b: AlbaranLine): number {
  const codeA = a.supplierArticleCode ? normalizeToken(a.supplierArticleCode) : "";
  const codeB = b.supplierArticleCode ? normalizeToken(b.supplierArticleCode) : "";
  if (codeA && codeA === codeB) return 1;
  const text = a.description && b.description ? similarity(a.description, b.description) : 0;
  if (text >= SAME_LINE_SIMILARITY) return text;
  // Without usable text, a row with the same quantity and amount is probably the same row.
  const sameNumbers =
    a.quantity !== null && sameReading("decimal", false, a.quantity, b.quantity) && sameReading("money", false, a.lineAmount, b.lineAmount);
  return sameNumbers ? 0.6 : text;
}

/** Pairs lines of two extractions in document order. Lines without a counterpart are left out. */
export function alignLines(primary: readonly AlbaranLine[], secondary: readonly AlbaranLine[]): [number, number][] {
  const rows = primary.length;
  const columns = secondary.length;
  const gain = primary.map((a) => secondary.map((b) => lineSimilarity(a, b) - SAME_LINE_SIMILARITY));
  // best[i][j]: the most that can be gained by pairing lines among the first i and the first j.
  const best = Array.from({ length: rows + 1 }, () => new Array<number>(columns + 1).fill(0));
  for (let i = 1; i <= rows; i += 1) {
    for (let j = 1; j <= columns; j += 1) {
      const paired = gain[i - 1][j - 1] > 0 ? best[i - 1][j - 1] + gain[i - 1][j - 1] : -Infinity;
      best[i][j] = Math.max(best[i - 1][j], best[i][j - 1], paired);
    }
  }

  const pairs: [number, number][] = [];
  let i = rows;
  let j = columns;
  while (i > 0 && j > 0) {
    const g = gain[i - 1][j - 1];
    if (g > 0 && best[i][j] === best[i - 1][j - 1] + g) {
      pairs.push([i - 1, j - 1]);
      i -= 1;
      j -= 1;
    } else if (best[i][j] === best[i - 1][j]) {
      i -= 1;
    } else {
      j -= 1;
    }
  }
  return pairs.reverse();
}

/**
 * Merges two finished extractions. Returns the first one with its confidences
 * adjusted, and the comparison. Neither input is modified.
 */
export function mergeConsensus(primary: AlbaranExtraction, secondary: AlbaranExtraction): { data: AlbaranExtraction; comparison: ConsensusComparison } {
  const data = structuredClone(primary);
  const differences: ConsensusComparison["differences"] = {};
  let compared = 0;
  let agreed = 0;

  /** Compares one value; records the difference and says whether the readings agree. */
  const check = (path: string, kind: FieldKind | "unit", fuzzy: boolean, a: unknown, b: unknown): boolean => {
    compared += 1;
    if (sameReading(kind, fuzzy, a, b)) {
      agreed += 1;
      return true;
    }
    differences[path] = { primary: a ?? null, secondary: b ?? null };
    return false;
  };
  const settle = (field: EvidencedField<unknown>, other: EvidencedField<unknown>, same: boolean) => {
    field.confidence = same ? Math.max(field.confidence, other.confidence, AGREED_CONFIDENCE) : Math.min(field.confidence, DISPUTED_CONFIDENCE);
  };

  const sameSubtype = check("subtype", "text", false, primary.subtype.value, secondary.subtype.value);
  data.subtype.confidence = sameSubtype
    ? Math.max(primary.subtype.confidence, secondary.subtype.confidence, AGREED_CONFIDENCE)
    : Math.min(primary.subtype.confidence, DISPUTED_CONFIDENCE);
  check("readability.status", "unit", false, primary.readability.status, secondary.readability.status);
  check("currency", "text", false, primary.currency, secondary.currency);

  for (const name of ALBARAN_HEADER_FIELDS) {
    const same = check(name, HEADER_FIELD_KIND[name], FUZZY_HEADER.has(name), primary[name].value, secondary[name].value);
    settle(data[name], secondary[name], same);
  }

  if ((primary.transport === null) !== (secondary.transport === null)) {
    compared += 1;
    differences.transport = { primary: primary.transport !== null, secondary: secondary.transport !== null };
  } else if (data.transport && secondary.transport) {
    for (const name of TRANSPORT_FIELDS) {
      const field = data.transport[name] as EvidencedField<unknown>;
      const other = secondary.transport[name] as EvidencedField<unknown>;
      settle(field, other, check(`transport.${name}`, TRANSPORT_FIELD_KIND[name], FUZZY_TRANSPORT.has(name), field.value, other.value));
    }
  }

  const pairs = alignLines(primary.lines, secondary.lines);
  const pairedPrimary = new Map(pairs);
  const pairedSecondary = new Set(pairs.map(([, index]) => index));
  const unmatchedLines: number[] = [];
  data.lines.forEach((line, index) => {
    const partner = pairedPrimary.get(index);
    if (partner === undefined) {
      compared += 1;
      unmatchedLines.push(index);
      line.confidence = Math.min(line.confidence, DISPUTED_CONFIDENCE);
      return;
    }
    const other = secondary.lines[partner];
    let same = true;
    for (const cell of LINE_CELLS) {
      if (!check(linePath(`o${index}`, cell), LINE_CELL_KIND[cell], FUZZY_CELLS.has(cell), line[cell], other[cell])) same = false;
    }
    line.confidence = same ? Math.max(line.confidence, other.confidence, AGREED_CONFIDENCE) : Math.min(line.confidence, DISPUTED_CONFIDENCE);
  });
  const extraLines = secondary.lines.filter((_, index) => !pairedSecondary.has(index));
  compared += extraLines.length;

  return { data, comparison: { differences, unmatchedLines, extraLines: structuredClone(extraLines), compared, agreed } };
}

/**
 * The comparison as validation issues for the working copy as it stands now.
 * A difference stops being an issue once a person has edited that value: by
 * then someone has looked at it and decided.
 *
 * `edited` holds the paths a person changed, as `editedPaths` returns them.
 * Issue paths use positions in the working copy ("lines.3.quantity").
 */
export function consensusIssues(report: ConsensusComparison, reviewed: ReviewedAlbaran, edited: ReadonlySet<string>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const positionOf = new Map(reviewed.lines.map((line, position) => [line.key, position]));
  const lineTouched = (key: string) => LINE_CELLS.some((cell) => edited.has(linePath(key, cell)));

  for (const path of Object.keys(report.differences)) {
    if (edited.has(path)) continue;
    const line = /^lines\[(o\d+)\]\.([A-Za-z]+)$/.exec(path);
    if (line) {
      const position = positionOf.get(line[1]);
      if (position !== undefined) issues.push({ code: "consensus_mismatch", severity: "warning", path: `lines.${position}.${line[2]}` });
    } else {
      issues.push({ code: "consensus_mismatch", severity: "warning", path: path === "readability.status" ? "readability" : path });
    }
  }

  for (const index of report.unmatchedLines) {
    const position = positionOf.get(`o${index}`);
    if (position !== undefined && !lineTouched(`o${index}`)) issues.push({ code: "consensus_line_unmatched", severity: "warning", path: `lines.${position}` });
  }

  const pending = pendingExtraLines(report, reviewed).length;
  if (pending > 0) issues.push({ code: "consensus_extra_lines", severity: "warning", path: "lines", params: { count: pending } });
  return issues;
}

/** Lines of the second extraction the reviewer has not added yet, with the key each would get. */
export function pendingExtraLines(report: ConsensusComparison, reviewed: ReviewedAlbaran): { key: string; line: AlbaranLine }[] {
  const present = new Set(reviewed.lines.map((line) => line.key));
  return report.extraLines.map((line, index) => ({ key: extraLineKey(index), line })).filter((entry) => !present.has(entry.key));
}
