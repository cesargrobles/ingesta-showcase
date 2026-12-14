/**
 * CSV the way a spreadsheet set to Spanish expects it: semicolons between
 * columns, a decimal comma, dates as dd/mm/aaaa, and UTF-8 with a byte order
 * mark so accents survive a double-click in Excel.
 */
import { strToU8, zipSync } from "fflate";
import { es } from "@/i18n/es";
import { formatDate, formatDateTime } from "@/lib/format";
import { DOCUMENT_COLUMNS, FLAT_COLUMNS, LINE_COLUMNS, LINE_KEY_COLUMNS, buildTable, flatRows, lineRows, type CellKind, type CellValue, type Table } from "./table";
import type { Exporter } from "./types";

const SEPARATOR = ";";
const BOM = "\uFEFF";

/**
 * Text taken from a supplier's document could start like a formula ("=…",
 * "+…", "-…", "@…"), which a spreadsheet would run. A leading apostrophe
 * makes the spreadsheet show it as the text it is.
 */
function safeText(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

function formatCell(kind: CellKind, value: CellValue): string {
  if (value === null || value === "") return "";
  switch (kind) {
    case "integer":
      return String(value);
    case "decimal":
      // Exact digits, decimal comma, no thousands separator: a number to a spreadsheet.
      return String(value).replace(".", ",");
    case "date":
      return formatDate(String(value)) || String(value);
    case "datetime":
      return formatDateTime(String(value)) || String(value);
    case "text":
      return safeText(String(value));
  }
}

const quote = (field: string) => (/[";\r\n]/.test(field) ? `"${field.replace(/"/g, '""')}"` : field);

export function toCsv(table: Table): string {
  const lines = [table.headers.map(quote).join(SEPARATOR)];
  for (const row of table.rows) lines.push(row.map((value, index) => quote(formatCell(table.kinds[index], value))).join(SEPARATOR));
  return `${BOM}${lines.join("\r\n")}\r\n`;
}

/** One flattened file: a row per line, with its document's columns repeated. */
export const csvExporter: Exporter = {
  extension: "csv",
  contentType: "text/csv; charset=utf-8",
  build: (documents) => strToU8(toCsv(buildTable(FLAT_COLUMNS, flatRows(documents)))),
};

/** Two files in a ZIP: documents, and lines that point back at their document. */
export const csvSplitExporter: Exporter = {
  extension: "zip",
  contentType: "application/zip",
  build: (documents) =>
    zipSync({
      [`${es.export.files.documents}.csv`]: strToU8(toCsv(buildTable(DOCUMENT_COLUMNS, documents))),
      [`${es.export.files.lines}.csv`]: strToU8(toCsv(buildTable([...LINE_KEY_COLUMNS, ...LINE_COLUMNS], lineRows(documents)))),
    }),
};
