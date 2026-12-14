/**
 * How extracted fields are named and shown on the review screen: the label of
 * a field path, the kind of value it holds, and its value in Spanish format.
 */
import { es } from "@/i18n/es";
import type { ValidationIssue } from "@/lib/extraction/issues";
import { ALBARAN_HEADER_FIELDS, TRANSPORT_FIELDS, type AlbaranHeaderField, type NormalizedUnit } from "@/lib/extraction/schema/albaran";
import { formatDate, formatDecimal } from "@/lib/format";
import {
  HEADER_FIELD_KIND,
  LINE_CELLS,
  LINE_CELL_KIND,
  TRANSPORT_FIELD_KIND,
  type FieldKind,
  type LineCell,
  type ReviewedAlbaran,
  type TransportField,
} from "@/lib/review/reviewed";

export type ValueKind = FieldKind | "unit" | "subtype" | "readability" | "currency";

/** DOM id of the control that edits a path, so issues and the history can jump to it. */
export function fieldId(path: string): string {
  return `campo-${path.replace(/[^A-Za-z0-9]+/g, "-").replace(/-$/, "")}`;
}

const LINE_PATH = /^lines\[([a-z0-9]+)\](?:\.([A-Za-z]+))?$/;

/** Splits "lines[o3].quantity" into its line key and cell. Null for any other path. */
export function parseLinePath(path: string): { key: string; cell: LineCell | null } | null {
  const match = LINE_PATH.exec(path);
  if (!match) return null;
  const cell = match[2] && (LINE_CELLS as readonly string[]).includes(match[2]) ? (match[2] as LineCell) : null;
  return { key: match[1], cell };
}

export function kindOfPath(path: string): ValueKind {
  if ((ALBARAN_HEADER_FIELDS as readonly string[]).includes(path)) return HEADER_FIELD_KIND[path as AlbaranHeaderField];
  if (path === "subtype") return "subtype";
  if (path === "currency") return "currency";
  if (path.startsWith("readability")) return "readability";
  if (path.startsWith("transport.")) return TRANSPORT_FIELD_KIND[path.slice("transport.".length) as TransportField] ?? "text";
  const line = parseLinePath(path);
  return line?.cell ? LINE_CELL_KIND[line.cell] : "text";
}

/** A stored value the way a person reads it: dd/mm/aaaa, 1.234,56, unit names. Empty for no value. */
export function displayValue(kind: ValueKind, value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value !== "string") return "";
  switch (kind) {
    case "date":
      return formatDate(value) || value;
    case "money":
      return formatDecimal(value, 2) || value;
    case "decimal":
      return formatDecimal(value) || value;
    case "unit":
      return es.unit[value as NormalizedUnit] ?? value;
    case "subtype":
      return value in es.albaranSubtype ? es.albaranSubtype[value as keyof typeof es.albaranSubtype].label : value;
    case "readability":
      return value in es.readability ? es.readability[value as keyof typeof es.readability] : value;
    default:
      return value;
  }
}

/** Name of a field path, complete enough to stand alone ("Línea 3, cantidad"). */
export function labelOfPath(path: string, reviewed: ReviewedAlbaran): string {
  const { form, validation, history } = es.review;
  if ((ALBARAN_HEADER_FIELDS as readonly string[]).includes(path)) return es.headerField[path as AlbaranHeaderField];
  if (path === "subtype") return form.subtype;
  if (path === "currency") return form.currency;
  if (path.startsWith("readability")) return form.readability;
  if (path === "transport") return form.sections.transport;
  if (path === "lines") return form.sections.lines;
  if (path.startsWith("transport.")) {
    const name = path.slice("transport.".length) as TransportField;
    return TRANSPORT_FIELDS.includes(name) ? es.transportField[name] : form.sections.transport;
  }
  const line = parseLinePath(path);
  if (line) {
    const found = reviewed.lines.find((candidate) => candidate.key === line.key);
    if (!found) return history.removedLine;
    return validation.line(found.lineNumber, line.cell ? es.lineCell[line.cell] : undefined);
  }
  return validation.wholeDocument;
}

/**
 * What the second extractor read for a path, when it differs from the first
 * and nobody has decided yet. `usable` says whether that reading can be put
 * in the field as it is.
 */
export function alternativeAt(
  consensus: { secondaryLabel: string; differences: Record<string, { primary: unknown; secondary: unknown }> } | null,
  edited: ReadonlySet<string>,
  path: string | null,
): { text: string; value: string | string[] | null; usable: boolean } | null {
  const difference = consensus && path ? consensus.differences[path] : undefined;
  if (!consensus || !path || !difference || edited.has(path)) return null;
  const { secondary } = difference;
  const usable = secondary === null || typeof secondary === "string" || Array.isArray(secondary);
  const shown = displayValue(kindOfPath(path), secondary);
  return {
    text: shown ? es.review.form.alternative(consensus.secondaryLabel, shown) : es.review.form.alternativeEmpty(consensus.secondaryLabel),
    value: usable ? (secondary as string | string[] | null) : null,
    usable,
  };
}

/** The message of an issue with its values filled in. */
export function issueMessage(issue: ValidationIssue): string {
  const template: string = es.validationIssue[issue.code] ?? issue.code;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(issue.params?.[name] ?? ""));
}

/** Issues attached to a path, most severe first. */
export function issuesAt(issues: readonly ValidationIssue[], path: string): ValidationIssue[] {
  const order = { error: 0, warning: 1, info: 2 } as const;
  return issues.filter((issue) => issue.path === path).sort((a, b) => order[a.severity] - order[b.severity]);
}

/** Moves the keyboard focus to the control that edits a path, if it is on screen. */
export function focusPath(path: string): void {
  const line = parseLinePath(path);
  const candidates = line && !line.cell ? [fieldId(`lines[${line.key}].description`)] : [fieldId(path)];
  if (path.startsWith("readability")) candidates.push(fieldId("readability.status"));
  if (path === "transport" || path === "lines") candidates.push(`seccion-${path}`);
  for (const id of candidates) {
    const element = document.getElementById(id);
    if (element) {
      element.scrollIntoView({ block: "center", behavior: "smooth" });
      element.focus({ preventScroll: true });
      return;
    }
  }
}
