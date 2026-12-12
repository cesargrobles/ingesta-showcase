/**
 * Synthetic albarán extractions for tests. Invented supplier and values;
 * only Acme's own tax id is real, because the rules depend on it.
 */
import { DEFAULT_SETTINGS } from "@/lib/config/settings";
import type { AlbaranExtraction, AlbaranLine } from "@/lib/extraction/schema/albaran";
import type { EvidencedField } from "@/lib/extraction/schema/fields";

export const OWN_TAX_ID = "A11111119";
/** Valid CIF control digit (computed by hand). */
export const SUPPLIER_TAX_ID = "B12345674";
export const TODAY = "2026-12-12";

export function field<T>(value: T | null, evidence: string | null = value === null ? null : String(value), confidence = 0.95): EvidencedField<T> {
  return { value, evidence, page: value === null ? null : 1, confidence };
}

export function line(overrides: Partial<AlbaranLine> = {}): AlbaranLine {
  return {
    lineNumber: 1,
    supplierArticleCode: "1000000001",
    description: "CINTA AISLANTE 20M X 19MM",
    quantity: "3",
    quantityAsWritten: "3,00",
    unitAsWritten: "UD",
    unit: "unit",
    unitPrice: "4.300",
    discountPercent: "55",
    lineAmount: "5.81",
    serviceDate: null,
    evidence: "1000000001 CINTA AISLANTE 20M X 19MM 3,00 4,300 55 5,81",
    page: 1,
    confidence: 0.95,
    ...overrides,
  };
}

export function albaran(overrides: Partial<AlbaranExtraction> = {}): AlbaranExtraction {
  return {
    readability: { status: "legible", reason: null },
    documentCount: 1,
    subtype: { value: "A", reason: "Albarán impreso con tabla de artículos", confidence: 0.95 },
    supplierName: field("SUMINISTROS EJEMPLO, S.L."),
    supplierTaxId: field(SUPPLIER_TAX_ID, "CIF: B-12345674"),
    customerName: field("APLICACIONES DE CATENARIA Y MONT.,S.A."),
    customerTaxId: field(OWN_TAX_ID, "NIF A11111119"),
    albaranNumber: field("500123", "ALBARÁN 500.123"),
    issueDate: field("2026-05-27", "FECHA 27/05/26"),
    deliveryDate: field<string>(null),
    orderNumber: field("P26/000120", "S/REF:P26/000120"),
    requester: field<string>(null),
    obra: field("23/002-00"),
    deliveryLocation: field("DEP.SUBESTACIONES"),
    currency: "EUR",
    netAmount: field("5.81", "NETO: 5,81"),
    totalAmount: field<string>(null),
    lines: [line()],
    transport: null,
    reviewerNotes: null,
    ...overrides,
  };
}

export const FINALIZE_CTX = {
  settings: DEFAULT_SETTINGS,
  ownTaxIds: [OWN_TAX_ID],
  today: TODAY,
};
