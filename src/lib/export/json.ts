/**
 * JSON export: everything about each document as reviewed, including the
 * source text, page and confidence of every field. Keys and stored values are
 * the application's own (English), since this file is for programs to read.
 */
import { strToU8 } from "fflate";
import type { ExportDocument, Exporter } from "./types";

export const JSON_EXPORT_VERSION = "ingesta-export-v1";

export function exportedDocument(document: ExportDocument) {
  return {
    id: document.id,
    filename: document.filename,
    pages: document.pageRange,
    fileHash: document.fileHash,
    batch: document.batchLabel,
    status: document.status,
    docType: document.docType,
    scanQuality: document.scanQuality,
    gold: { inSet: document.goldSet, split: document.goldSplit },
    createdAt: document.createdAt,
    validatedAt: document.validatedAt,
    extraction: document.extraction,
    data: document.data,
  };
}

export const jsonExporter: Exporter = {
  extension: "json",
  contentType: "application/json; charset=utf-8",
  build: (documents, context) =>
    strToU8(
      `${JSON.stringify({ format: JSON_EXPORT_VERSION, exportedAt: context.exportedAt, documents: documents.map(exportedDocument) }, null, 2)}\n`,
    ),
};
