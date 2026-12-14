/**
 * Excel workbook (.xlsx) with a sheet of documents and a sheet of lines.
 *
 * Written directly as the handful of XML files a workbook is, zipped. That
 * keeps amounts exact: a number read as "387.71" is written into the file as
 * those same digits, never passing through a floating-point value here.
 * Dates are real date cells shown as dd/mm/aaaa; text is always stored as
 * text, so nothing from a document can be run as a formula.
 */
import { strToU8, zipSync } from "fflate";
import { es } from "@/i18n/es";
import { formatDateTime } from "@/lib/format";
import { DOCUMENT_COLUMNS, LINE_COLUMNS, LINE_KEY_COLUMNS, buildTable, lineRows, type CellKind, type CellValue, type Table } from "./table";
import type { Exporter } from "./types";

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONSHIPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_RELATIONSHIPS = "http://schemas.openxmlformats.org/package/2006/relationships";
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** Cell styles, by position in <cellXfs> below. */
const STYLE = { plain: 0, heading: 1, date: 2 } as const;
const DECIMAL = /^-?\d+(\.\d+)?$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Day 0 of Excel's calendar, as days before 1970-01-01. */
const EXCEL_EPOCH_OFFSET = 25569;
const COLUMN_WIDTH: Record<CellKind, number> = { text: 26, integer: 10, decimal: 14, date: 13, datetime: 18 };

function escapeXml(text: string): string {
  return (
    text
      // Characters XML 1.0 cannot carry at all.
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  );
}

/** "A", "B", … "Z", "AA", … for a 0-based column. */
export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

const textCell = (ref: string, text: string, style: number) =>
  `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;

function cell(ref: string, kind: CellKind, value: CellValue): string {
  if (value === null || value === "") return "";
  const text = String(value);
  if ((kind === "decimal" || kind === "integer") && DECIMAL.test(text)) return `<c r="${ref}"><v>${text}</v></c>`;
  if (kind === "date") {
    const match = ISO_DATE.exec(text);
    if (match) {
      const serial = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000 + EXCEL_EPOCH_OFFSET;
      return `<c r="${ref}" s="${STYLE.date}"><v>${serial}</v></c>`;
    }
  }
  // Moments are written as read in the office (dd/mm/aaaa hh:mm), since a cell has no time zone.
  return textCell(ref, kind === "datetime" ? formatDateTime(text) || text : text, STYLE.plain);
}

function sheetXml(table: Table): string {
  const cols = table.kinds
    .map((kind, index) => {
      const width = Math.max(COLUMN_WIDTH[kind], Math.min(40, table.headers[index].length + 3));
      return `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`;
    })
    .join("");
  const heading = `<row r="1">${table.headers.map((header, index) => textCell(`${columnName(index)}1`, header, STYLE.heading)).join("")}</row>`;
  const rows = table.rows
    .map((row, rowIndex) => {
      const number = rowIndex + 2;
      return `<row r="${number}">${row.map((value, index) => cell(`${columnName(index)}${number}`, table.kinds[index], value)).join("")}</row>`;
    })
    .join("");
  // The heading row stays in view while scrolling.
  const view = '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>';
  return `${XML}<worksheet xmlns="${MAIN}">${view}<cols>${cols}</cols><sheetData>${heading}${rows}</sheetData></worksheet>`;
}

const STYLES_XML = `${XML}<styleSheet xmlns="${MAIN}">
<numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/** Builds a workbook from named tables, one sheet each. */
export function buildWorkbook(sheets: readonly { name: string; table: Table }[]): Uint8Array {
  const sheetEntries = sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
  const contentTypes = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheetEntries.join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
  const rootRels = `${XML}<Relationships xmlns="${PACKAGE_RELATIONSHIPS}"><Relationship Id="rId1" Type="${RELATIONSHIPS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbook = `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONSHIPS}"><bookViews><workbookView/></bookViews><sheets>${sheets
    .map((sheet, index) => `<sheet name="${escapeXml(sheet.name.slice(0, 31))}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
    .join("")}</sheets></workbook>`;
  const workbookRels = `${XML}<Relationships xmlns="${PACKAGE_RELATIONSHIPS}">${sheets
    .map((_, index) => `<Relationship Id="rId${index + 1}" Type="${RELATIONSHIPS}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`)
    .join("")}<Relationship Id="rId${sheets.length + 1}" Type="${RELATIONSHIPS}/styles" Target="styles.xml"/></Relationships>`;

  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(contentTypes),
    "_rels/.rels": strToU8(rootRels),
    "xl/workbook.xml": strToU8(workbook),
    "xl/_rels/workbook.xml.rels": strToU8(workbookRels),
    "xl/styles.xml": strToU8(STYLES_XML),
  };
  sheets.forEach((sheet, index) => {
    files[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(sheetXml(sheet.table));
  });
  return zipSync(files);
}

export const xlsxExporter: Exporter = {
  extension: "xlsx",
  contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  build: (documents) =>
    buildWorkbook([
      { name: es.export.sheets.documents, table: buildTable(DOCUMENT_COLUMNS, documents) },
      { name: es.export.sheets.lines, table: buildTable([...LINE_KEY_COLUMNS, ...LINE_COLUMNS], lineRows(documents)) },
    ]),
};
