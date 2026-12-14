/**
 * Gold-set export for the evaluation harness (the doc-extractor repository):
 * a ZIP with one `gold/<id>.json` per validated document of the set, plus a
 * `manifest.csv` that lists them.
 *
 * A gold file holds the truth a person confirmed: header values and lines,
 * without evidence or confidence. The fields that tie an albarán to its
 * purchase order (`pedido`) are present and empty; they are filled when the
 * matching phase exists.
 */
import { strToU8, zipSync } from "fflate";
import { ALBARAN_HEADER_FIELDS, TRANSPORT_FIELDS, type AlbaranExtraction } from "@/lib/extraction/schema/albaran";
import type { ExportDocument, Exporter } from "./types";

export const GOLD_VERSION = 1;

const snake = (name: string) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

function header(data: AlbaranExtraction): Record<string, string | null> {
  const fields: Record<string, string | null> = {};
  for (const name of ALBARAN_HEADER_FIELDS) {
    fields[snake(name)] = data[name].value;
    // Currency sits with the amounts it belongs to.
    if (name === "deliveryLocation") fields.currency = data.currency;
  }
  return fields;
}

function transport(data: AlbaranExtraction): Record<string, string | string[] | null> | null {
  if (!data.transport) return null;
  const block = data.transport;
  return Object.fromEntries(TRANSPORT_FIELDS.map((name) => [snake(name), block[name].value]));
}

export function goldDocument(document: ExportDocument) {
  const { data } = document;
  return {
    gold_version: GOLD_VERSION,
    id: document.id,
    source: {
      filename: document.filename,
      page_start: document.pageRange?.start ?? null,
      page_end: document.pageRange?.end ?? null,
      file_hash: document.fileHash,
      scan_quality: document.scanQuality,
    },
    split: document.goldSplit,
    doc_type: document.docType,
    subtype: data.subtype.value,
    legibility: data.readability.status,
    header: header(data),
    lines: data.lines.map((line) => ({
      line_number: line.lineNumber,
      supplier_article_code: line.supplierArticleCode,
      description: line.description,
      quantity: line.quantity,
      quantity_as_written: line.quantityAsWritten,
      unit_as_written: line.unitAsWritten,
      unit: line.unit,
      unit_price: line.unitPrice,
      discount_percent: line.discountPercent,
      line_amount: line.lineAmount,
      service_date: line.serviceDate,
    })),
    transport: transport(data),
    // Left empty until albaranes are matched to purchase orders.
    pedido: { pedido_id: null, no_order: null, line_mapping: [] as { albaran_line: number; pedido_line: number }[] },
    validated_at: document.validatedAt,
    // Which extractor's reading the reviewer started from.
    prelabel: { extractor: document.extraction.label, kind: document.extraction.kind, schema_version: document.extraction.schemaVersion },
  };
}

const MANIFEST_COLUMNS = ["id", "file", "source_filename", "page_start", "page_end", "split", "subtype", "legibility", "scan_quality", "lines"] as const;

/** Plain comma-separated manifest for scripts: values quoted when they need it. */
function manifest(documents: readonly ExportDocument[]): string {
  const quote = (value: string | number | null) => {
    const text = value === null ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rows = documents.map((document) =>
    [
      document.id,
      `gold/${document.id}.json`,
      document.filename,
      document.pageRange?.start ?? null,
      document.pageRange?.end ?? null,
      document.goldSplit,
      document.data.subtype.value,
      document.data.readability.status,
      document.scanQuality,
      document.data.lines.length,
    ]
      .map(quote)
      .join(","),
  );
  return `${[MANIFEST_COLUMNS.join(","), ...rows].join("\n")}\n`;
}

export const goldExporter: Exporter = {
  extension: "zip",
  contentType: "application/zip",
  build: (documents) => {
    const files: Record<string, Uint8Array> = { "manifest.csv": strToU8(manifest(documents)) };
    for (const document of documents) files[`gold/${document.id}.json`] = strToU8(`${JSON.stringify(goldDocument(document), null, 2)}\n`);
    return zipSync(files);
  },
};
