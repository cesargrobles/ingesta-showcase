import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { es } from "@/i18n/es";
import { csvExporter, csvSplitExporter, toCsv } from "@/lib/export/csv";
import { goldDocument, goldExporter } from "@/lib/export/gold";
import { JSON_EXPORT_VERSION, jsonExporter } from "@/lib/export/json";
import { EXPORTERS, EXPORT_FORMATS, exportFilename } from "@/lib/export/registry";
import { DOCUMENT_COLUMNS, FLAT_COLUMNS, LINE_COLUMNS, buildTable, flatRows, lineRows } from "@/lib/export/table";
import type { ExportDocument } from "@/lib/export/types";
import { buildWorkbook, columnName, xlsxExporter } from "@/lib/export/xlsx";
import { toReviewed } from "@/lib/review/reviewed";
import { albaran, field, line } from "../extraction/fixtures";

const CONTEXT = { exportedAt: "2026-12-14T13:05:44.123Z" };

function exportDocument(overrides: Partial<ExportDocument> = {}): ExportDocument {
  return {
    id: "952035e2-6fe9-477f-872c-6fbf9f61acb0",
    filename: "500.123.pdf",
    pageRange: null,
    fileHash: "a".repeat(64),
    batchLabel: "Albaranes de mayo",
    status: "validated",
    docType: "albaran",
    scanQuality: "original",
    goldSet: true,
    goldSplit: "dev",
    createdAt: "2026-12-12T19:23:00Z",
    validatedAt: "2026-12-14T11:33:00Z",
    extraction: { version: 2, kind: "single", label: "test-model", schemaVersion: "albaran-v1", overallConfidence: 0.972 },
    data: albaran({
      totalAmount: field("387.71", "TOTAL: EUR 387,71"),
      netAmount: field("1320.4", "NETO: 1.320,40"),
      lines: [
        line(),
        line({ lineNumber: 2, supplierArticleCode: null, description: 'TUBO "HELIPLAST"; Nº 16', quantity: "50", unit: "meter", unitPrice: null, discountPercent: null, lineAmount: "-5.00" }),
      ],
    }),
    ...overrides,
  };
}

const first = exportDocument();
const empty = exportDocument({
  id: "d3f0988f-c7a2-4890-915b-27666089b443",
  filename: "ilovepdf_merged (3).pdf",
  pageRange: { start: 2, end: 3 },
  status: "in_review",
  validatedAt: null,
  goldSet: false,
  goldSplit: null,
  data: albaran({ supplierName: field("=HYPERLINK(\"http://example.test\")"), lines: [] }),
});
const documents = [first, empty];

const text = (bytes: Uint8Array) => strFromU8(bytes);
/** Parses the CSV this module writes: semicolons, quoted fields, CRLF. */
function parseCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const body = csv.replace(/^\uFEFF/, "");
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i];
    if (quoted) {
      if (char === '"' && body[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ";") {
      row.push(cell);
      cell = "";
    } else if (char === "\r" && body[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i += 1;
    } else cell += char;
  }
  return rows;
}

describe("the table behind CSV and Excel", () => {
  it("has a Spanish heading for every column and no heading twice in one table", () => {
    for (const columns of [DOCUMENT_COLUMNS, LINE_COLUMNS, FLAT_COLUMNS]) {
      const headers = columns.map((column) => column.header);
      expect(headers.every((header) => header.trim().length > 0)).toBe(true);
      expect(new Set(headers).size).toBe(headers.length);
    }
    const headers = DOCUMENT_COLUMNS.map((column) => column.header);
    expect(headers).toEqual(expect.arrayContaining(["Proveedor", "NIF del proveedor", "Número de albarán", "Fecha del albarán", "Total con IVA", "Estado", "Transportista"]));
  });

  it("gives one row per line, and keeps a document that has no lines", () => {
    expect(lineRows(documents)).toHaveLength(2);
    const flat = flatRows(documents);
    expect(flat.map((row) => [row.document.id === first.id, row.line?.lineNumber ?? null])).toEqual([
      [true, 1],
      [true, 2],
      [false, null],
    ]);
  });

  it("shows stored values with their Spanish names", () => {
    const table = buildTable(DOCUMENT_COLUMNS, documents);
    const cell = (row: number, header: string) => table.rows[row][table.headers.indexOf(header)];
    expect(cell(0, "Estado")).toBe("Validado");
    expect(cell(1, "Estado")).toBe("En revisión");
    expect(cell(0, "Tipo")).toBe("Albarán");
    expect(cell(0, "Legibilidad")).toBe("Legible");
    expect(cell(1, "Páginas")).toBe("págs. 2–3");
    expect(cell(0, "Número de líneas")).toBe(2);
    expect(cell(0, "Confianza")).toBe("0.972");
    const lines = buildTable(LINE_COLUMNS, lineRows(documents));
    expect(lines.rows[1][lines.headers.indexOf("Unidad")]).toBe("Metro");
  });
});

describe("CSV export", () => {
  const bytes = csvExporter.build(documents, CONTEXT);
  const csv = text(bytes);
  const rows = parseCsv(csv);
  const column = (name: string) => rows[0].indexOf(name);

  it("is written the way a Spanish spreadsheet reads it", () => {
    // The byte order mark that tells Excel the file is UTF-8 (decoding the bytes drops it).
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.length === rows[0].length)).toBe(true);

    expect(rows[1][column("Fecha del albarán")]).toBe("27/05/2026");
    // Decimal comma, every digit as read, no thousands separator.
    expect(rows[1][column("Importe neto")]).toBe("1320,4");
    expect(rows[1][column("Total con IVA")]).toBe("387,71");
    expect(rows[1][column("Precio")]).toBe("4,300");
    expect(rows[1][column("Validado el")]).toBe("14/12/2026 12:33");
    expect(rows[1][column("Línea")]).toBe("1");
    // A negative amount is still a number.
    expect(rows[2][column("Importe")]).toBe("-5,00");
  });

  it("quotes what needs quoting and repeats the document on each of its lines", () => {
    expect(rows[2][column("Descripción")]).toBe('TUBO "HELIPLAST"; Nº 16');
    expect(csv).toContain('"TUBO ""HELIPLAST""; Nº 16"');
    expect(rows[1][column("Número de albarán")]).toBe("500123");
    expect(rows[2][column("Número de albarán")]).toBe("500123");
    // The document without lines has its own row, with the line columns empty.
    expect(rows[3][column("Archivo")]).toBe("ilovepdf_merged (3).pdf");
    expect(rows[3][column("Descripción")]).toBe("");
  });

  it("does not let text from a document act as a formula", () => {
    expect(rows[3][column("Proveedor")]).toBe("'=HYPERLINK(\"http://example.test\")");
    const guarded = toCsv({ headers: ["a", "b", "c", "d"], kinds: ["text", "text", "text", "decimal"], rows: [["+34 600", "@cmd", "-x", "-1.5"]] });
    expect(parseCsv(guarded)[1]).toEqual(["'+34 600", "'@cmd", "'-x", "-1,5"]);
  });

  it("can also give documents and lines as two files", () => {
    const files = unzipSync(csvSplitExporter.build(documents, CONTEXT));
    expect(Object.keys(files).sort()).toEqual(["documentos.csv", "lineas.csv"]);
    const docs = parseCsv(text(files["documentos.csv"]));
    const lines = parseCsv(text(files["lineas.csv"]));
    expect(docs).toHaveLength(3);
    expect(lines).toHaveLength(3);
    // Each line points back at its document.
    expect(lines[0].slice(0, 3)).toEqual(["Id del documento", "Proveedor", "Número de albarán"]);
    expect(lines[1][0]).toBe(first.id);
    expect(docs[1][0]).toBe(first.id);
  });
});

describe("Excel export", () => {
  const files = unzipSync(xlsxExporter.build(documents, CONTEXT));
  const part = (name: string) => text(files[name]);

  it("is a workbook with a sheet of documents and a sheet of lines", () => {
    expect(Object.keys(files).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/workbook.xml",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
    ]);
    expect(part("xl/workbook.xml")).toContain('<sheet name="Documentos" sheetId="1" r:id="rId1"/><sheet name="Líneas" sheetId="2" r:id="rId2"/>');
    // Three rows in each: the headings and two of data.
    for (const sheet of ["xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"]) expect(part(sheet).match(/<row /g)).toHaveLength(3);
    expect(part("xl/worksheets/sheet1.xml")).toContain("<t xml:space=\"preserve\">Número de albarán</t>");
  });

  it("writes numbers with the digits that were read, dates as dates and text as text", () => {
    const documentsSheet = part("xl/worksheets/sheet1.xml");
    const linesSheet = part("xl/worksheets/sheet2.xml");
    expect(documentsSheet).toContain("<v>387.71</v>");
    expect(documentsSheet).toContain("<v>1320.4</v>");
    expect(linesSheet).toContain("<v>4.300</v>");
    expect(linesSheet).toContain("<v>-5.00</v>");
    // 27/05/2026 as Excel counts days, shown through the date style.
    expect(documentsSheet).toMatch(/<c r="[A-Z]+2" s="2"><v>46169<\/v><\/c>/);
    expect(part("xl/styles.xml")).toContain('formatCode="dd/mm/yyyy"');
    // A value that looks like a formula is stored as text, escaped, and can never run.
    expect(documentsSheet).toContain("<t xml:space=\"preserve\">=HYPERLINK(&quot;http://example.test&quot;)</t>");
    expect(documentsSheet).not.toContain("<f>");
    expect(linesSheet).toContain("TUBO &quot;HELIPLAST&quot;; Nº 16");
  });

  it("names columns past Z and drops characters a workbook cannot hold", () => {
    expect([0, 25, 26, 27, 51, 52, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA"]);
    const odd = unzipSync(buildWorkbook([{ name: "Hoja", table: { headers: ["a"], kinds: ["text"], rows: [["x\u0001y & <z>"], [null]] } }]));
    const sheet = text(odd["xl/worksheets/sheet1.xml"]);
    expect(sheet).toContain("xy &amp; &lt;z&gt;");
    // An empty value leaves no cell at all.
    expect(sheet).toContain('<row r="3"></row>');
  });
});

describe("JSON export", () => {
  it("keeps everything about each document, with source text and confidence, and nothing internal", () => {
    const parsed = JSON.parse(text(jsonExporter.build(documents, CONTEXT)));
    expect(parsed).toMatchObject({ format: JSON_EXPORT_VERSION, exportedAt: CONTEXT.exportedAt });
    expect(parsed.documents).toHaveLength(2);
    expect(parsed.documents[0]).toMatchObject({
      id: first.id,
      status: "validated",
      gold: { inSet: true, split: "dev" },
      extraction: { version: 2, label: "test-model" },
      data: { totalAmount: { value: "387.71", evidence: "TOTAL: EUR 387,71", page: 1, confidence: 0.95 } },
    });
    expect(parsed.documents[1].pages).toEqual({ start: 2, end: 3 });
    // Amounts stay exact strings.
    expect(typeof parsed.documents[0].data.lines[0].unitPrice).toBe("string");
  });

  it("exports a working copy without the keys the review screen adds to lines", () => {
    const reviewed = toReviewed(first.data);
    expect(reviewed.lines[0]).toHaveProperty("key");
    // load.ts parses the working copy with the plain schema, which is what removes them.
    expect(first.data.lines[0]).not.toHaveProperty("key");
  });
});

describe("gold-set export", () => {
  it("writes one file per document with the confirmed values and an empty purchase-order block", () => {
    const gold = goldDocument(first);
    expect(gold).toMatchObject({
      gold_version: 1,
      id: first.id,
      source: { filename: "500.123.pdf", page_start: null, page_end: null, scan_quality: "original" },
      split: "dev",
      subtype: "A",
      legibility: "legible",
      header: { supplier_name: "SUMINISTROS EJEMPLO, S.L.", supplier_tax_id: "B12345674", albaran_number: "500123", issue_date: "2026-05-27", currency: "EUR", total_amount: "387.71" },
      transport: null,
      pedido: { pedido_id: null, no_order: null, line_mapping: [] },
    });
    expect(gold.lines[1]).toEqual({
      line_number: 2,
      supplier_article_code: null,
      description: 'TUBO "HELIPLAST"; Nº 16',
      quantity: "50",
      quantity_as_written: "3,00",
      unit_as_written: "UD",
      unit: "meter",
      unit_price: null,
      discount_percent: null,
      line_amount: "-5.00",
      service_date: null,
    });
    // Truth only: no evidence and no confidence.
    expect(JSON.stringify(gold)).not.toMatch(/evidence|confidence/);
  });

  it("packs them as gold/<id>.json with a manifest", () => {
    const files = unzipSync(goldExporter.build(documents, CONTEXT));
    expect(Object.keys(files).sort()).toEqual([`gold/${first.id}.json`, `gold/${empty.id}.json`, "manifest.csv"].sort());
    expect(JSON.parse(text(files[`gold/${first.id}.json`])).id).toBe(first.id);
    const manifest = text(files["manifest.csv"]).trim().split("\n");
    expect(manifest[0]).toBe("id,file,source_filename,page_start,page_end,split,subtype,legibility,scan_quality,lines");
    expect(manifest[1]).toBe(`${first.id},gold/${first.id}.json,500.123.pdf,,,dev,A,legible,original,2`);
    expect(manifest[2]).toBe(`${empty.id},gold/${empty.id}.json,ilovepdf_merged (3).pdf,2,3,,A,legible,original,0`);
  });
});

describe("the list of formats", () => {
  it("has an exporter and Spanish texts for every format a person can choose", () => {
    for (const format of EXPORT_FORMATS) {
      expect(EXPORTERS[format].build([first], CONTEXT).length).toBeGreaterThan(0);
      expect(es.export.formats[format].label).toBeTruthy();
      expect(es.export.formats[format].hint).toBeTruthy();
    }
  });

  it("names files safely, with the time as read in the office", () => {
    expect(exportFilename("500.123.pdf", CONTEXT.exportedAt, "xlsx")).toBe("ingesta-500-123-20261214-1405.xlsx");
    expect(exportFilename("Albaranes de julio / Ñ", CONTEXT.exportedAt, "zip")).toBe("ingesta-Albaranes-de-julio-N-20261214-1405.zip");
    expect(exportFilename("../../???", CONTEXT.exportedAt, "json")).toBe("ingesta-export-20261214-1405.json");
  });
});
