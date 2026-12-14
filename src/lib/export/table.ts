/**
 * The tabular view of exported documents, shared by CSV and Excel: which
 * columns exist, their Spanish headings and how each value is typed. Values
 * stay in canonical form here (dates as YYYY-MM-DD, numbers as exact decimal
 * strings); each format writes them its own way.
 */
import { es } from "@/i18n/es";
import type { AlbaranSubtype, DocType } from "@/lib/domain/document";
import {
  ALBARAN_HEADER_FIELDS,
  TRANSPORT_FIELDS,
  type AlbaranHeaderField,
  type AlbaranLine,
} from "@/lib/extraction/schema/albaran";
import { HEADER_FIELD_KIND, LINE_CELL_KIND, TRANSPORT_FIELD_KIND, type FieldKind, type LineCell, type TransportField } from "@/lib/review/reviewed";
import type { ExportDocument } from "./types";

export type CellKind = "text" | "integer" | "decimal" | "date" | "datetime";
export type CellValue = string | number | null;

export interface Column<Row> {
  header: string;
  kind: CellKind;
  value: (row: Row) => CellValue;
}

/** A line with the document it belongs to. `line` is null for a document without lines in the flattened view. */
export interface LineRow {
  document: ExportDocument;
  line: AlbaranLine | null;
}

const cellKind = (kind: FieldKind | "unit"): CellKind => (kind === "decimal" || kind === "money" ? "decimal" : kind === "date" ? "date" : "text");
const listed = (value: unknown): CellValue => (Array.isArray(value) ? value.join(", ") : (value as CellValue));
const columns = es.export.columns;

const headerColumn = (name: AlbaranHeaderField): Column<ExportDocument> => ({
  header: es.headerField[name],
  kind: cellKind(HEADER_FIELD_KIND[name]),
  value: (document) => document.data[name].value,
});

const transportColumn = (name: TransportField): Column<ExportDocument> => ({
  header: es.transportField[name],
  kind: cellKind(TRANSPORT_FIELD_KIND[name]),
  value: (document) => listed(document.data.transport?.[name].value ?? null),
});

const AMOUNTS: readonly AlbaranHeaderField[] = ["netAmount", "totalAmount"];

/** One row per document. */
export const DOCUMENT_COLUMNS: readonly Column<ExportDocument>[] = [
  { header: columns.documentId, kind: "text", value: (document) => document.id },
  { header: columns.file, kind: "text", value: (document) => document.filename },
  {
    header: columns.pages,
    kind: "text",
    value: (document) => (document.pageRange ? es.documents.pagesOfFile(document.pageRange.start, document.pageRange.end) : null),
  },
  { header: columns.batch, kind: "text", value: (document) => document.batchLabel },
  { header: columns.status, kind: "text", value: (document) => es.status[document.status] },
  { header: columns.docType, kind: "text", value: (document) => (document.docType ? (es.docType[document.docType as DocType] ?? document.docType) : null) },
  { header: columns.subtype, kind: "text", value: (document) => document.data.subtype.value satisfies AlbaranSubtype | null },
  { header: columns.readability, kind: "text", value: (document) => es.readability[document.data.readability.status] },
  ...ALBARAN_HEADER_FIELDS.filter((name) => !AMOUNTS.includes(name)).map(headerColumn),
  { header: columns.currency, kind: "text", value: (document) => document.data.currency },
  ...AMOUNTS.map(headerColumn),
  { header: columns.lineCount, kind: "integer", value: (document) => document.data.lines.length },
  ...TRANSPORT_FIELDS.map(transportColumn),
  {
    header: columns.confidence,
    kind: "decimal",
    value: (document) => (document.extraction.overallConfidence === null ? null : document.extraction.overallConfidence.toFixed(3)),
  },
  { header: columns.validatedAt, kind: "datetime", value: (document) => document.validatedAt },
  { header: columns.extractor, kind: "text", value: (document) => document.extraction.label },
  { header: columns.version, kind: "integer", value: (document) => document.extraction.version },
];

const lineColumn = (cell: LineCell): Column<LineRow> => ({
  header: es.lineCell[cell],
  kind: cellKind(LINE_CELL_KIND[cell]),
  value: ({ line }) => {
    if (!line) return null;
    return cell === "unit" ? (line.unit ? es.unit[line.unit] : null) : line[cell];
  },
});

/** What a line says, without anything about its document. */
export const LINE_COLUMNS: readonly Column<LineRow>[] = [
  { header: columns.lineNumber, kind: "integer", value: ({ line }) => line?.lineNumber ?? null },
  lineColumn("supplierArticleCode"),
  lineColumn("description"),
  lineColumn("quantity"),
  { header: columns.quantityAsWritten, kind: "text", value: ({ line }) => line?.quantityAsWritten ?? null },
  lineColumn("unitAsWritten"),
  lineColumn("unit"),
  lineColumn("unitPrice"),
  lineColumn("discountPercent"),
  lineColumn("lineAmount"),
  lineColumn("serviceDate"),
];

/** The columns that tie a line to its document when lines travel in a file or sheet of their own. */
export const LINE_KEY_COLUMNS: readonly Column<LineRow>[] = [
  { header: columns.documentId, kind: "text", value: ({ document }) => document.id },
  { header: es.headerField.supplierName, kind: "text", value: ({ document }) => document.data.supplierName.value },
  { header: es.headerField.albaranNumber, kind: "text", value: ({ document }) => document.data.albaranNumber.value },
];

/** Every column of the flattened view: the document's, then the line's. */
export const FLAT_COLUMNS: readonly Column<LineRow>[] = [
  ...DOCUMENT_COLUMNS.map((column) => ({ ...column, value: ({ document }: LineRow) => column.value(document) })),
  ...LINE_COLUMNS,
];

/** One row per line. */
export function lineRows(documents: readonly ExportDocument[]): LineRow[] {
  return documents.flatMap((document) => document.data.lines.map((line) => ({ document, line })));
}

/** One row per line, and one row for each document that has no lines, so no document is lost. */
export function flatRows(documents: readonly ExportDocument[]): LineRow[] {
  return documents.flatMap((document): LineRow[] =>
    document.data.lines.length > 0 ? document.data.lines.map((line) => ({ document, line })) : [{ document, line: null }],
  );
}

export interface Table {
  headers: string[];
  kinds: CellKind[];
  rows: CellValue[][];
}

export function buildTable<Row>(columnList: readonly Column<Row>[], rows: readonly Row[]): Table {
  return {
    headers: columnList.map((column) => column.header),
    kinds: columnList.map((column) => column.kind),
    rows: rows.map((row) => columnList.map((column) => column.value(row))),
  };
}
