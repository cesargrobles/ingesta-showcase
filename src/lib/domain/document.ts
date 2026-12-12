/**
 * Core document vocabulary. Values are stored in English; the Spanish labels
 * live in src/i18n/es.ts. The database CHECK constraints must list the same
 * values (tests/db/migrations.test.ts fails if they drift apart).
 */

export const DOCUMENT_STATUSES = [
  "uploaded",
  "preprocessing",
  "illegible",
  "split",
  "queued",
  "extracting",
  "extracted",
  "in_review",
  "validated",
  "exported",
  // Future phases
  "enriching",
  "enriched",
  "loading_erp",
  "loaded",
  "failed",
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const DOC_TYPES = [
  "albaran",
  "factura",
  "factura_rectificativa",
  "pedido",
  "presupuesto",
  "otro",
] as const;
export type DocType = (typeof DOC_TYPES)[number];

/**
 * Albarán subtypes.
 *   A  material albarán printed by the supplier's ERP
 *   B  handwritten albarán from a receipt book
 *   S  service hired by Acme (machine or truck rental, cranes, transport)
 *   C  transport paid by the supplier (Acme is only the consignee)
 * S vs C is decided by who hires the transport, never by where the file was filed.
 */
export const ALBARAN_SUBTYPES = ["A", "B", "S", "C"] as const;
export type AlbaranSubtype = (typeof ALBARAN_SUBTYPES)[number];

/** Internal pipeline stages. `preprocess` runs automatically after upload. */
export const PIPELINE_STAGES = ["upload", "preprocess", "extract", "enrich", "erp_load"] as const;
export type PipelineStageId = (typeof PIPELINE_STAGES)[number];

export const SCAN_QUALITIES = ["original", "rescan"] as const;
export type ScanQuality = (typeof SCAN_QUALITIES)[number];

export const GOLD_SPLITS = ["dev", "test"] as const;
export type GoldSplit = (typeof GOLD_SPLITS)[number];

export const USER_ROLES = ["admin", "operator"] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** Where an extractor processes the document. Drives the residency policy. */
export const DATA_RESIDENCIES = ["local", "eu", "non_eu"] as const;
export type DataResidency = (typeof DATA_RESIDENCIES)[number];
