/**
 * Albarán extraction schema, version 1.
 *
 * What one extractor returns for one document: a header, lines, and for
 * transport documents a transport block. Every header value carries evidence,
 * page and confidence (see evidencedField). Lines carry them once per line,
 * because the evidence of a line is the row as written.
 *
 * It already holds what albarán ↔ pedido matching (phase 3) will need:
 * supplier tax id, order number or requester, obra, date, and per line the
 * supplier article code, unit as written plus a normalized unit, and quantity.
 *
 * Changing the shape means a new version: add albaran-v2, keep v1 readable.
 */
import { z } from "zod";
import { ALBARAN_SUBTYPES } from "@/lib/domain/document";
import { confidence, decimalString, evidencedField, isoDate, pageNumber } from "./fields";

export const ALBARAN_SCHEMA_VERSION = "albaran-v1";

export const NORMALIZED_UNITS = [
  "unit",
  "meter",
  "square_meter",
  "cubic_meter",
  "kilogram",
  "tonne",
  "liter",
  "hour",
  "day",
  "trip",
  "haul",
  "roll",
  "box",
  "bag",
  "pallet",
  "set",
  "other",
] as const;
export type NormalizedUnit = (typeof NORMALIZED_UNITS)[number];

export const READABILITY_STATUSES = ["legible", "partially_legible", "illegible"] as const;
export type ReadabilityStatus = (typeof READABILITY_STATUSES)[number];

const text = z.string().min(1);

export const albaranLineSchema = z.object({
  lineNumber: z.number().int().min(1).describe("Position of the line in the document, starting at 1"),
  supplierArticleCode: z
    .string()
    .nullable()
    .describe("The supplier's own article or product code, as printed. null if there is none"),
  description: z.string().nullable().describe("Description of the material or service, as written"),
  quantity: decimalString.nullable().describe("Quantity as a decimal, e.g. '3 ½' -> 3.5, '1.250,5' -> 1250.5"),
  quantityAsWritten: z.string().nullable().describe("Quantity exactly as written, e.g. '3 ½'"),
  unitAsWritten: z.string().nullable().describe("Unit exactly as written, e.g. 'UD', 'ML', 'H', 'Jor.'"),
  unit: z
    .enum(NORMALIZED_UNITS)
    .nullable()
    .describe(
      "Normalized unit: hour for horas, day for jornadas/días, trip for viajes, haul for portes, unit for unidades. other if none fits; null if no unit is written",
    ),
  unitPrice: decimalString.nullable().describe("Price per unit, only if printed"),
  discountPercent: decimalString
    .nullable()
    .describe(
      "Total discount in percent, only if printed. Chained discounts are combined: '50 10' -> 55 (1 - 0.50 × 0.90). 'NETO' means no discount: null",
    ),
  lineAmount: decimalString.nullable().describe("Amount of the line, only if printed"),
  serviceDate: isoDate.nullable().describe("Date of the service or delivery on this line, if the line has its own date"),
  evidence: z.string().nullable().describe("The row exactly as written in the document"),
  page: pageNumber.nullable(),
  confidence,
});
export type AlbaranLine = z.infer<typeof albaranLineSchema>;

export const transportSchema = z.object({
  hiredBy: evidencedField(text, "Contratante: who hires the carrier (decides S vs C)"),
  hiredByTaxId: evidencedField(text, "Tax id of the contratante, without spaces, dots or dashes"),
  sender: evidencedField(text, "Remitente / cargador"),
  consignee: evidencedField(text, "Consignatario / destinatario"),
  carrier: evidencedField(text, "Transport company that carries the goods (empresa contratada / transportista)"),
  carrierTaxId: evidencedField(text, "Tax id of the transport company, without spaces, dots or dashes"),
  referencedAlbaranes: evidencedField(
    z.array(z.string()),
    "Albarán numbers cited in the document, one entry each, as written without the 'ALB.' label",
  ),
  loadingDate: evidencedField(isoDate, "Fecha de carga"),
  unloadingDate: evidencedField(isoDate, "Fecha de descarga"),
  destination: evidencedField(text, "Lugar de entrega / destino"),
  weightKg: evidencedField(decimalString, "Total weight in kilograms"),
  packages: evidencedField(decimalString, "Number of packages (bultos)"),
  goodsDescription: evidencedField(text, "Description of the goods carried (mercancía)"),
});
export type AlbaranTransport = z.infer<typeof transportSchema>;

export const albaranExtractionSchema = z.object({
  readability: z.object({
    status: z.enum(READABILITY_STATUSES),
    reason: z
      .string()
      .nullable()
      .describe("In Spanish, why the document is not fully legible. null when legible"),
  }),
  documentCount: z
    .number()
    .int()
    .min(0)
    .describe("How many different albaranes or documents the pages contain. A merged PDF may contain several"),
  subtype: z.object({
    value: z.enum(ALBARAN_SUBTYPES).nullable(),
    reason: z.string().nullable().describe("Short reason for the subtype, in Spanish. For S or C, say who hires the transport"),
    confidence,
  }),
  supplierName: evidencedField(text, "Company that issues the albarán. Never Acme"),
  supplierTaxId: evidencedField(text, "Supplier CIF/NIF without spaces, dots or dashes. Never an Acme tax id"),
  customerName: evidencedField(text, "Customer the albarán is addressed to (normally Acme)"),
  customerTaxId: evidencedField(text, "Customer CIF/NIF without spaces, dots or dashes"),
  albaranNumber: evidencedField(text, "Albarán number given by the supplier"),
  issueDate: evidencedField(isoDate, "Date of the albarán"),
  deliveryDate: evidencedField(isoDate, "Delivery date, only if written separately from the albarán date"),
  orderNumber: evidencedField(text, "Acme purchase order number. null if absent or if the field holds a person's name"),
  requester: evidencedField(text, "Solicitante: person at Acme who placed the order, e.g. a name written in 'Nº PEDIDO'"),
  obra: evidencedField(text, "Acme work site code (obra), e.g. 23/001-01"),
  deliveryLocation: evidencedField(text, "Delivery place or site description without a code"),
  currency: z.string().nullable().describe("ISO currency code if amounts are present, e.g. EUR"),
  netAmount: evidencedField(decimalString, "Total before VAT, only if printed"),
  totalAmount: evidencedField(decimalString, "Total including VAT, only if printed"),
  lines: z.array(albaranLineSchema).describe("Line items in document order. No subtotal, tax or total rows"),
  transport: transportSchema
    .nullable()
    .describe("Fill for subtype C and for transport documents of subtype S; otherwise null"),
  reviewerNotes: z
    .string()
    .nullable()
    .describe("Brief remarks in Spanish for the person reviewing, e.g. handwritten corrections or ambiguous digits"),
});
export type AlbaranExtraction = z.infer<typeof albaranExtractionSchema>;

/** Header fields that carry evidence, in display order. */
export const ALBARAN_HEADER_FIELDS = [
  "supplierName",
  "supplierTaxId",
  "customerName",
  "customerTaxId",
  "albaranNumber",
  "issueDate",
  "deliveryDate",
  "orderNumber",
  "requester",
  "obra",
  "deliveryLocation",
  "netAmount",
  "totalAmount",
] as const satisfies readonly (keyof AlbaranExtraction)[];
export type AlbaranHeaderField = (typeof ALBARAN_HEADER_FIELDS)[number];

export const TRANSPORT_FIELDS = Object.keys(transportSchema.shape) as (keyof AlbaranTransport)[];
