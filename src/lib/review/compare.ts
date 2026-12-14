/**
 * Field-by-field difference between two extractions of the same document,
 * for comparing versions (another extractor, another prompt). Lines are
 * compared by position.
 */
import {
  ALBARAN_HEADER_FIELDS,
  TRANSPORT_FIELDS,
  type AlbaranExtraction,
  type AlbaranHeaderField,
} from "@/lib/extraction/schema/albaran";
import {
  HEADER_FIELD_KIND,
  LINE_CELLS,
  LINE_CELL_KIND,
  TRANSPORT_FIELD_KIND,
  type FieldKind,
  type LineCell,
  type TransportField,
} from "./reviewed";

export type DifferenceTarget =
  | { kind: "header"; field: AlbaranHeaderField }
  | { kind: "subtype" }
  | { kind: "currency" }
  | { kind: "transport"; field: TransportField }
  /** A whole line that only one side has: that side carries its description ("" if it has none), the other null. `line` is 1-based. */
  | { kind: "line"; line: number }
  | { kind: "cell"; line: number; cell: LineCell };

export interface FieldDifference {
  target: DifferenceTarget;
  left: unknown;
  right: unknown;
}

/** "3", "3.0" and "3.00" are the same number; only how many zeros were printed differs. */
function canonical(kind: FieldKind | "unit" | null, value: unknown): unknown {
  if ((kind === "decimal" || kind === "money") && typeof value === "string" && value.includes(".")) {
    return value.replace(/0+$/, "").replace(/\.$/, "");
  }
  return value ?? null;
}

const same = (kind: FieldKind | "unit" | null, a: unknown, b: unknown) =>
  JSON.stringify(canonical(kind, a)) === JSON.stringify(canonical(kind, b));

export function compareExtractions(left: AlbaranExtraction, right: AlbaranExtraction): FieldDifference[] {
  const differences: FieldDifference[] = [];
  const check = (target: DifferenceTarget, kind: FieldKind | "unit" | null, a: unknown, b: unknown) => {
    if (!same(kind, a, b)) differences.push({ target, left: a ?? null, right: b ?? null });
  };

  check({ kind: "subtype" }, null, left.subtype.value, right.subtype.value);
  for (const field of ALBARAN_HEADER_FIELDS) check({ kind: "header", field }, HEADER_FIELD_KIND[field], left[field].value, right[field].value);
  check({ kind: "currency" }, null, left.currency, right.currency);

  for (const field of TRANSPORT_FIELDS) {
    check({ kind: "transport", field }, TRANSPORT_FIELD_KIND[field], left.transport?.[field].value, right.transport?.[field].value);
  }

  const lineCount = Math.max(left.lines.length, right.lines.length);
  for (let index = 0; index < lineCount; index += 1) {
    const a = left.lines[index];
    const b = right.lines[index];
    if (!a || !b) {
      differences.push({ target: { kind: "line", line: index + 1 }, left: a ? (a.description ?? "") : null, right: b ? (b.description ?? "") : null });
      continue;
    }
    for (const cell of LINE_CELLS) check({ kind: "cell", line: index + 1, cell }, LINE_CELL_KIND[cell], a[cell], b[cell]);
  }
  return differences;
}
