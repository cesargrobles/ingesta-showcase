/**
 * The exporter: turns reviewed documents into files. It is a module of its
 * own, usable after any stage, and knows nothing about the database or the
 * screen: it takes documents in and gives bytes out.
 *
 * Formats are registered in registry.ts, so another layout (an ERP's import
 * file, for example) is one more entry there.
 */
import type { DocumentStatus, GoldSplit, ScanQuality } from "@/lib/domain/document";
import type { AlbaranExtraction } from "@/lib/extraction/schema/albaran";

/** A document as the exporters see it: what identifies it plus its data as reviewed. */
export interface ExportDocument {
  id: string;
  filename: string;
  /** Page range inside the original file, for documents split out of a merged file. */
  pageRange: { start: number; end: number } | null;
  fileHash: string;
  batchLabel: string | null;
  status: DocumentStatus;
  docType: string | null;
  scanQuality: ScanQuality;
  goldSet: boolean;
  goldSplit: GoldSplit | null;
  createdAt: string;
  validatedAt: string | null;
  extraction: {
    version: number;
    /** "single" or "consensus". */
    kind: string;
    /** Model name, or the extractor profile when the extractor reports no model. */
    label: string;
    schemaVersion: string;
    overallConfidence: number | null;
  };
  /** The reviewer's working copy: the extractor's reading with the corrections applied. */
  data: AlbaranExtraction;
}

export interface ExportContext {
  /** ISO timestamp written into the files that carry one. */
  exportedAt: string;
}

export interface Exporter {
  /** File extension without the dot. */
  extension: string;
  contentType: string;
  build(documents: readonly ExportDocument[], context: ExportContext): Uint8Array;
}
