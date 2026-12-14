/**
 * The reviewer's working copy of an albarán extraction and the edits a person
 * can make to it. Pure code shared by the browser (to show an edit at once)
 * and the server (which applies the same edit to the stored copy and is the
 * one that counts).
 *
 * The extractor's own result (`extractions.data`) is never changed. The
 * working copy (`extractions.reviewed_data`) has the same shape, plus a stable
 * `key` on every line so rows can be added and removed without losing track of
 * which original line each one is. A field counts as "edited" when its value
 * differs from the extractor's; putting the original value back un-edits it.
 */
import { z } from "zod";
import { ALBARAN_SUBTYPES } from "@/lib/domain/document";
import {
  ALBARAN_HEADER_FIELDS,
  NORMALIZED_UNITS,
  READABILITY_STATUSES,
  TRANSPORT_FIELDS,
  albaranExtractionSchema,
  albaranLineSchema,
  type AlbaranExtraction,
  type AlbaranHeaderField,
  type AlbaranLine,
  type AlbaranTransport,
} from "@/lib/extraction/schema/albaran";
import { DECIMAL_PATTERN, type EvidencedField } from "@/lib/extraction/schema/fields";
import { normalizeTaxId } from "@/lib/extraction/tax-id";

/** "o3" is line 3 (0-based) of the extractor's result; "n…" is a line added by a reviewer. */
const LINE_KEY = /^(o\d{1,4}|n[a-z0-9]{6,12})$/;
const NEW_LINE_KEY = /^n[a-z0-9]{6,12}$/;

export const reviewedLineSchema = albaranLineSchema.extend({ key: z.string().regex(LINE_KEY) });
export type ReviewedLine = z.infer<typeof reviewedLineSchema>;

export const reviewedAlbaranSchema = albaranExtractionSchema.extend({ lines: z.array(reviewedLineSchema) });
export type ReviewedAlbaran = z.infer<typeof reviewedAlbaranSchema>;

/** Reads a stored working copy. One that has never been edited has no line keys yet; they are added here. */
export function toReviewed(stored: unknown): ReviewedAlbaran {
  const withKeys =
    stored && typeof stored === "object" && Array.isArray((stored as { lines?: unknown }).lines)
      ? {
          ...(stored as object),
          lines: (stored as { lines: Record<string, unknown>[] }).lines.map((line, index) =>
            line && typeof line === "object" && typeof line.key === "string" ? line : { ...line, key: `o${index}` },
          ),
        }
      : stored;
  return reviewedAlbaranSchema.parse(withKeys);
}

/** Index of the extractor's line a key refers to, or null for a line added by a reviewer. */
export function originalLineIndex(key: string): number | null {
  return key.startsWith("o") ? Number(key.slice(1)) : null;
}

// ---------------------------------------------------------------------------
// What can be edited
// ---------------------------------------------------------------------------

export type FieldKind = "text" | "taxId" | "date" | "decimal" | "money" | "list";

export const HEADER_FIELD_KIND: Record<AlbaranHeaderField, FieldKind> = {
  supplierName: "text",
  supplierTaxId: "taxId",
  customerName: "text",
  customerTaxId: "taxId",
  albaranNumber: "text",
  issueDate: "date",
  deliveryDate: "date",
  orderNumber: "text",
  requester: "text",
  obra: "text",
  deliveryLocation: "text",
  netAmount: "money",
  totalAmount: "money",
};

export type TransportField = keyof AlbaranTransport;

export const TRANSPORT_FIELD_KIND: Record<TransportField, FieldKind> = {
  hiredBy: "text",
  hiredByTaxId: "taxId",
  sender: "text",
  consignee: "text",
  carrier: "text",
  carrierTaxId: "taxId",
  referencedAlbaranes: "list",
  loadingDate: "date",
  unloadingDate: "date",
  destination: "text",
  weightKg: "decimal",
  packages: "decimal",
  goodsDescription: "text",
};

export const LINE_CELLS = [
  "supplierArticleCode",
  "description",
  "quantity",
  "unitAsWritten",
  "unit",
  "unitPrice",
  "discountPercent",
  "lineAmount",
  "serviceDate",
] as const satisfies readonly (keyof AlbaranLine)[];
export type LineCell = (typeof LINE_CELLS)[number];

export const LINE_CELL_KIND: Record<LineCell, FieldKind | "unit"> = {
  supplierArticleCode: "text",
  description: "text",
  quantity: "decimal",
  unitAsWritten: "text",
  unit: "unit",
  unitPrice: "decimal",
  discountPercent: "decimal",
  lineAmount: "money",
  serviceDate: "date",
};

/** Path of a line ("lines[o3]") or of one of its cells ("lines[o3].quantity"). */
export function linePath(key: string, cell?: LineCell): string {
  return cell ? `lines[${key}].${cell}` : `lines[${key}]`;
}

const LINE_PATH = /^lines\[([a-z0-9]+)\]\.([A-Za-z]+)$/;

// ---------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------

const editValue = z.union([z.string().max(2000), z.array(z.string().max(200)).max(50), z.null()]);

export const reviewEditSchema = z.discriminatedUnion("op", [
  /** Values travel in canonical form: dates as YYYY-MM-DD, numbers as 1234.56. */
  z.object({ op: z.literal("set"), path: z.string().min(1).max(80), value: editValue }),
  z.object({ op: z.literal("add_line"), key: z.string().regex(NEW_LINE_KEY), afterKey: z.string().regex(LINE_KEY).nullable() }),
  z.object({ op: z.literal("remove_line"), key: z.string().regex(LINE_KEY) }),
  z.object({ op: z.literal("set_transport"), present: z.boolean() }),
]);
export type ReviewEdit = z.infer<typeof reviewEditSchema>;

export type EditErrorCode = "unknown_path" | "invalid_value" | "unknown_line" | "duplicate_line";

export class EditError extends Error {
  constructor(
    readonly code: EditErrorCode,
    readonly path: string,
  ) {
    super(`Edit refused (${code}) at "${path}"`);
    this.name = "EditError";
  }
}

/** One row for the audit trail (`field_corrections`). */
export interface Correction {
  fieldPath: string;
  operation: "update" | "add_row" | "remove_row";
  /** The value just before this edit. */
  previousValue: unknown;
  newValue: unknown;
}

type Value = string | string[] | null;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Checks a value for its kind of field and returns it in stored form. */
function coerce(kind: FieldKind | "unit", value: Value, path: string): Value {
  const fail = () => new EditError("invalid_value", path);
  if (kind === "list") {
    if (value === null) return null;
    if (!Array.isArray(value)) throw fail();
    const items = value.map((item) => item.trim()).filter(Boolean);
    return items.length > 0 ? items : null;
  }
  if (Array.isArray(value)) throw fail();
  const text = value?.trim() ?? "";
  if (text === "") return null;
  switch (kind) {
    case "text":
      if (text.length > 500) throw fail();
      return text;
    case "taxId": {
      const id = normalizeTaxId(text);
      if (id === "" || id.length > 20) throw fail();
      return id;
    }
    case "date":
      if (!z.iso.date().safeParse(text).success) throw fail();
      return text;
    case "decimal":
    case "money":
      if (!DECIMAL_PATTERN.test(text) || text.length > 30) throw fail();
      return text;
    case "unit":
      if (!(NORMALIZED_UNITS as readonly string[]).includes(text)) throw fail();
      return text;
  }
}

/** A field as a person leaves it: their value, the extractor's pointer to where it is, full confidence. */
function editedField<T>(original: EvidencedField<T> | undefined, value: T | null): EvidencedField<T> {
  if (original && same(original.value, value)) return structuredClone(original);
  return { value, evidence: original?.evidence ?? null, page: original?.page ?? null, confidence: 1 };
}

function emptyTransport(): AlbaranTransport {
  const field = { value: null, evidence: null, page: null, confidence: 1 };
  return Object.fromEntries(TRANSPORT_FIELDS.map((name) => [name, { ...field }])) as unknown as AlbaranTransport;
}

function emptyLine(key: string): ReviewedLine {
  return {
    key,
    lineNumber: 1,
    supplierArticleCode: null,
    description: null,
    quantity: null,
    quantityAsWritten: null,
    unitAsWritten: null,
    unit: null,
    unitPrice: null,
    discountPercent: null,
    lineAmount: null,
    serviceDate: null,
    evidence: null,
    page: null,
    confidence: 1,
  };
}

/** Cells of a working-copy line that differ from the extractor's line. Every filled cell for an added line. */
export function editedCells(original: AlbaranExtraction, line: ReviewedLine): LineCell[] {
  const index = originalLineIndex(line.key);
  const source = index === null ? undefined : original.lines[index];
  return LINE_CELLS.filter((cell) => !same(line[cell], source ? source[cell] : null));
}

function renumber(lines: ReviewedLine[]): ReviewedLine[] {
  return lines.map((line, index) => (line.lineNumber === index + 1 ? line : { ...line, lineNumber: index + 1 }));
}

function withoutKey(line: ReviewedLine): AlbaranLine {
  const copy: Partial<ReviewedLine> = { ...line };
  delete copy.key;
  return copy as AlbaranLine;
}

/**
 * Applies one edit to a working copy and says what to write to the audit
 * trail (null when the edit changes nothing). Never mutates its arguments.
 * Throws EditError for a path that cannot be edited or a value of the wrong kind.
 */
export function applyEdit(
  original: AlbaranExtraction,
  current: ReviewedAlbaran,
  edit: ReviewEdit,
): { reviewed: ReviewedAlbaran; correction: Correction | null } {
  const unchanged = { reviewed: current, correction: null };

  if (edit.op === "set_transport") {
    if (edit.present === (current.transport !== null)) return unchanged;
    const transport = edit.present ? structuredClone(original.transport) ?? emptyTransport() : null;
    return {
      reviewed: { ...current, transport },
      correction: { fieldPath: "transport", operation: "update", previousValue: current.transport, newValue: transport },
    };
  }

  if (edit.op === "add_line") {
    if (current.lines.some((line) => line.key === edit.key)) throw new EditError("duplicate_line", linePath(edit.key));
    const after = edit.afterKey === null ? current.lines.length - 1 : current.lines.findIndex((line) => line.key === edit.afterKey);
    if (edit.afterKey !== null && after < 0) throw new EditError("unknown_line", linePath(edit.afterKey));
    const lines = [...current.lines];
    lines.splice(after + 1, 0, emptyLine(edit.key));
    return {
      reviewed: { ...current, lines: renumber(lines) },
      correction: { fieldPath: linePath(edit.key), operation: "add_row", previousValue: null, newValue: { position: after + 2 } },
    };
  }

  if (edit.op === "remove_line") {
    const line = current.lines.find((candidate) => candidate.key === edit.key);
    if (!line) throw new EditError("unknown_line", linePath(edit.key));
    return {
      reviewed: { ...current, lines: renumber(current.lines.filter((candidate) => candidate.key !== edit.key)) },
      correction: { fieldPath: linePath(edit.key), operation: "remove_row", previousValue: withoutKey(line), newValue: null },
    };
  }

  const { path } = edit;
  const update = (reviewed: ReviewedAlbaran, previousValue: unknown, newValue: unknown) =>
    same(previousValue, newValue)
      ? unchanged
      : { reviewed, correction: { fieldPath: path, operation: "update" as const, previousValue, newValue } };

  if ((ALBARAN_HEADER_FIELDS as readonly string[]).includes(path)) {
    const name = path as AlbaranHeaderField;
    const value = coerce(HEADER_FIELD_KIND[name], edit.value, path) as string | null;
    return update({ ...current, [name]: editedField(original[name], value) }, current[name].value, value);
  }

  if (path === "subtype") {
    const value = coerce("text", edit.value, path);
    if (value !== null && !(ALBARAN_SUBTYPES as readonly string[]).includes(value as string)) throw new EditError("invalid_value", path);
    const subtype = same(original.subtype.value, value)
      ? structuredClone(original.subtype)
      : { value: value as ReviewedAlbaran["subtype"]["value"], reason: original.subtype.reason, confidence: 1 };
    return update({ ...current, subtype }, current.subtype.value, value);
  }

  if (path === "currency") {
    const value = (coerce("text", edit.value, path) as string | null)?.toUpperCase() ?? null;
    if (value !== null && !/^[A-Z]{3}$/.test(value)) throw new EditError("invalid_value", path);
    return update({ ...current, currency: value }, current.currency, value);
  }

  if (path === "readability.status") {
    const value = edit.value;
    if (typeof value !== "string" || !(READABILITY_STATUSES as readonly string[]).includes(value)) throw new EditError("invalid_value", path);
    const status = value as ReviewedAlbaran["readability"]["status"];
    return update({ ...current, readability: { ...current.readability, status } }, current.readability.status, status);
  }

  if (path.startsWith("transport.")) {
    const name = path.slice("transport.".length) as TransportField;
    if (!TRANSPORT_FIELDS.includes(name) || !current.transport) throw new EditError("unknown_path", path);
    const value = coerce(TRANSPORT_FIELD_KIND[name], edit.value, path);
    const field = editedField(original.transport?.[name] as EvidencedField<unknown> | undefined, value);
    return update({ ...current, transport: { ...current.transport, [name]: field } }, current.transport[name].value, value);
  }

  const lineMatch = LINE_PATH.exec(path);
  if (lineMatch) {
    const [, key, cellName] = lineMatch;
    if (!(LINE_CELLS as readonly string[]).includes(cellName)) throw new EditError("unknown_path", path);
    const cell = cellName as LineCell;
    const position = current.lines.findIndex((line) => line.key === key);
    if (position < 0) throw new EditError("unknown_line", path);

    const before = current.lines[position];
    const value = coerce(LINE_CELL_KIND[cell], edit.value, path);
    const line = { ...before, [cell]: value } as ReviewedLine;
    // A line a person has touched is theirs; one put back as it was is the extractor's again.
    const index = originalLineIndex(key);
    const source = index === null ? undefined : original.lines[index];
    line.confidence = source && editedCells(original, line).length === 0 ? source.confidence : 1;

    const lines = [...current.lines];
    lines[position] = line;
    return update({ ...current, lines }, before[cell], value);
  }

  throw new EditError("unknown_path", path);
}

// ---------------------------------------------------------------------------
// What a person has changed
// ---------------------------------------------------------------------------

/**
 * Paths whose value differs from the extractor's, in the same form edits use:
 * "supplierName", "subtype", "transport", "transport.carrier",
 * "lines[o2].quantity", and "lines[n…]" for an added line.
 */
export function editedPaths(original: AlbaranExtraction, reviewed: ReviewedAlbaran): string[] {
  const paths: string[] = [];
  for (const name of ALBARAN_HEADER_FIELDS) {
    if (!same(original[name].value, reviewed[name].value)) paths.push(name);
  }
  if (!same(original.subtype.value, reviewed.subtype.value)) paths.push("subtype");
  if (!same(original.currency, reviewed.currency)) paths.push("currency");
  if (original.readability.status !== reviewed.readability.status) paths.push("readability.status");

  if ((original.transport === null) !== (reviewed.transport === null)) paths.push("transport");
  if (reviewed.transport) {
    for (const name of TRANSPORT_FIELDS) {
      if (!same(original.transport?.[name].value ?? null, reviewed.transport[name].value)) paths.push(`transport.${name}`);
    }
  }

  for (const line of reviewed.lines) {
    if (originalLineIndex(line.key) === null) paths.push(linePath(line.key));
    for (const cell of editedCells(original, line)) paths.push(linePath(line.key, cell));
  }
  return paths;
}

/** How many of the extractor's lines a reviewer has removed. */
export function removedLineCount(original: AlbaranExtraction, reviewed: ReviewedAlbaran): number {
  const kept = new Set(reviewed.lines.map((line) => originalLineIndex(line.key)));
  return original.lines.filter((_, index) => !kept.has(index)).length;
}
