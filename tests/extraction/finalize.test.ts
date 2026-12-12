import { describe, expect, it } from "vitest";
import { finalizeAlbaran } from "@/lib/extraction/albaran/finalize";
import type { AlbaranTransport } from "@/lib/extraction/schema/albaran";
import { isValidSpanishTaxId, normalizeTaxId, taxIdKind } from "@/lib/extraction/tax-id";
import { albaran, field, FINALIZE_CTX, line, SUPPLIER_TAX_ID, OWN_TAX_ID } from "./fixtures";

const codes = (result: ReturnType<typeof finalizeAlbaran>) => result.issues.map((issue) => issue.code);

function transport(overrides: Partial<AlbaranTransport> = {}): AlbaranTransport {
  return {
    hiredBy: field("SUMINISTROS EJEMPLO, S.L."),
    hiredByTaxId: field<string>(null),
    sender: field("FUNDICIONES DEL SUR"),
    consignee: field("ACME"),
    carrier: field("TRANSPORTES EJEMPLO E HIJOS S.L."),
    carrierTaxId: field<string>(null),
    referencedAlbaranes: field(["2421"], "ALB. 2421"),
    loadingDate: field("2026-04-08", "08/04/2026"),
    unloadingDate: field("2026-04-09", "09/04/2026"),
    destination: field("ESTACION FFCC"),
    weightKg: field("10000", "10.000 KG"),
    packages: field<string>(null),
    goodsDescription: field("MATERIAL FERRICO"),
    ...overrides,
  };
}

describe("tax ids", () => {
  it("normalizes printed forms and drops an ES prefix", () => {
    expect(normalizeTaxId("A-33.333.337")).toBe("A33333337");
    expect(normalizeTaxId("es b22222228")).toBe("B22222228");
  });

  it("validates CIF, DNI and NIE control characters", () => {
    expect(isValidSpanishTaxId(OWN_TAX_ID)).toBe(true);
    expect(isValidSpanishTaxId(SUPPLIER_TAX_ID)).toBe(true);
    expect(isValidSpanishTaxId("B12345675")).toBe(false);
    expect(isValidSpanishTaxId("12345678Z")).toBe(true);
    expect(isValidSpanishTaxId("12345678A")).toBe(false);
    expect(isValidSpanishTaxId("X1234567L")).toBe(true);
    expect(taxIdKind("HUGO")).toBeNull();
  });
});

describe("finalizeAlbaran", () => {
  it("leaves a clean extraction untouched and confident", () => {
    const result = finalizeAlbaran(albaran(), FINALIZE_CTX);
    expect(result.issues).toEqual([]);
    expect(result.data.supplierTaxId.value).toBe(SUPPLIER_TAX_ID);
    expect(result.overallConfidence).toBeGreaterThan(0.9);
  });

  it("never keeps Acme's tax id or name as the supplier", () => {
    const result = finalizeAlbaran(
      albaran({
        supplierTaxId: field("A-11111119", "NIF A11111119"),
        supplierName: field("APLICACIONES DE CATENARIA Y MONTAJES ELECTRICOS S.A."),
      }),
      FINALIZE_CTX,
    );
    expect(result.data.supplierTaxId.value).toBeNull();
    expect(result.data.supplierName.value).toBeNull();
    expect(codes(result)).toContain("supplier_is_own_company");
    expect(codes(result)).toContain("supplier_missing");
  });

  it("moves a person's name from the order number to the requester", () => {
    const result = finalizeAlbaran(albaran({ orderNumber: field("ANA EJEMPLO", "Nº PEDIDO: ANA EJEMPLO") }), FINALIZE_CTX);
    expect(result.data.orderNumber.value).toBeNull();
    expect(result.data.requester.value).toBe("ANA EJEMPLO");
    expect(result.issues).toContainEqual({ code: "order_number_moved_to_requester", severity: "info", path: "orderNumber" });
  });

  it("flags order numbers and obras that do not follow the configured patterns", () => {
    const result = finalizeAlbaran(
      albaran({ orderNumber: field("4500123", "Pedido 4500123"), obra: field("OBRA 7", "OBRA 7") }),
      FINALIZE_CTX,
    );
    expect(codes(result)).toEqual(expect.arrayContaining(["order_number_pattern_mismatch", "obra_pattern_mismatch"]));
    expect(result.data.orderNumber.value).toBe("4500123");
  });

  it("flags invalid tax ids without removing them", () => {
    const result = finalizeAlbaran(albaran({ supplierTaxId: field("B12345675", "CIF B12345675") }), FINALIZE_CTX);
    expect(result.data.supplierTaxId.value).toBe("B12345675");
    expect(result.issues).toContainEqual({ code: "tax_id_invalid", severity: "warning", path: "supplierTaxId" });
  });

  it("checks dates against today and the maximum age", () => {
    const future = finalizeAlbaran(albaran({ issueDate: field("2027-01-15", "15/01/27") }), FINALIZE_CTX);
    expect(codes(future)).toContain("date_in_future");
    const old = finalizeAlbaran(albaran({ issueDate: field("2019-03-01", "01/03/19") }), FINALIZE_CTX);
    expect(codes(old)).toContain("date_too_old");
  });

  it("checks line arithmetic, including combined discounts, and the net total", () => {
    const ok = finalizeAlbaran(
      albaran({
        lines: [line({ quantity: "3", unitPrice: "6.590", discountPercent: "55", lineAmount: "8.90" })],
        netAmount: field("8.90", "NETO 8,90"),
      }),
      FINALIZE_CTX,
    );
    expect(ok.issues).toEqual([]);

    const wrong = finalizeAlbaran(albaran({ lines: [line({ lineAmount: "9.99" })], netAmount: field("9.99", "9,99") }), FINALIZE_CTX);
    expect(wrong.issues).toContainEqual({
      code: "line_amount_mismatch",
      severity: "warning",
      path: "lines.0.lineAmount",
      params: { expected: "5.81" },
    });

    const net = finalizeAlbaran(albaran({ netAmount: field("100.00", "NETO 100,00") }), FINALIZE_CTX);
    expect(codes(net)).toContain("net_amount_mismatch");
  });

  it("flags lines without quantity or unit, and documents without lines", () => {
    const result = finalizeAlbaran(
      albaran({
        lines: [
          line({ quantity: null, unit: null, lineAmount: null }),
          line({ lineNumber: 2, unit: null, lineAmount: null }),
          line({ lineNumber: 3, lineAmount: null }),
        ],
      }),
      FINALIZE_CTX,
    );
    expect(codes(result)).toContain("line_missing_quantity");
    // Missing units are reported once for the document, listing the lines.
    expect(result.issues.filter((issue) => issue.code === "line_missing_unit")).toEqual([
      { code: "line_missing_unit", severity: "warning", path: "lines", params: { count: 2, lines: "1, 2" } },
    ]);
    expect(codes(finalizeAlbaran(albaran({ lines: [] }), FINALIZE_CTX))).toContain("no_lines");
  });

  it("caps confidence when a value has no evidence or is not in it", () => {
    const result = finalizeAlbaran(
      albaran({
        albaranNumber: { value: "500123", evidence: null, page: null, confidence: 0.99 },
        orderNumber: field("P26/000999", "S/REF:P26/000120"),
      }),
      FINALIZE_CTX,
    );
    expect(result.issues).toContainEqual({ code: "missing_evidence", severity: "warning", path: "albaranNumber" });
    expect(result.issues).toContainEqual({ code: "value_not_in_evidence", severity: "warning", path: "orderNumber" });
    expect(result.data.albaranNumber.confidence).toBe(0.5);
    expect(result.data.orderNumber.confidence).toBe(0.5);
  });

  it("raises an error when a supposed C document is hired by Acme (it is an S)", () => {
    const hiredByOwnCompany = finalizeAlbaran(
      albaran({
        subtype: { value: "C", reason: "Carta de porte", confidence: 0.8 },
        lines: [],
        transport: transport({ hiredBy: field("ACME"), hiredByTaxId: field(OWN_TAX_ID) }),
      }),
      FINALIZE_CTX,
    );
    expect(hiredByOwnCompany.issues).toContainEqual({ code: "subtype_c_hired_by_own_company", severity: "error", path: "subtype" });
    expect(hiredByOwnCompany.overallConfidence).toBeLessThanOrEqual(0.5);

    const supplierTransport = finalizeAlbaran(
      albaran({ subtype: { value: "C", reason: "Carta de porte", confidence: 0.9 }, lines: [], transport: transport() }),
      FINALIZE_CTX,
    );
    expect(codes(supplierTransport)).not.toContain("subtype_c_hired_by_own_company");
    expect(codes(supplierTransport)).not.toContain("no_lines");
  });

  it("scores an illegible document zero and reports merged files", () => {
    const result = finalizeAlbaran(
      albaran({ readability: { status: "illegible", reason: "Texto perdido en el escaneo" }, documentCount: 2 }),
      FINALIZE_CTX,
    );
    expect(codes(result)).toEqual(expect.arrayContaining(["illegible", "multiple_documents"]));
    expect(result.overallConfidence).toBe(0);
  });

  it("does not mutate its input", () => {
    const input = albaran({ supplierTaxId: field(OWN_TAX_ID) });
    finalizeAlbaran(input, FINALIZE_CTX);
    expect(input.supplierTaxId.value).toBe(OWN_TAX_ID);
  });
});
