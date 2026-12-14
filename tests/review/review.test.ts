import { describe, expect, it } from "vitest";
import { es } from "@/i18n/es";
import { ALBARAN_HEADER_FIELDS, TRANSPORT_FIELDS } from "@/lib/extraction/schema/albaran";
import { compareExtractions } from "@/lib/review/compare";
import {
  EditError,
  LINE_CELLS,
  applyEdit,
  editedPaths,
  removedLineCount,
  reviewedAlbaranSchema,
  toReviewed,
  type ReviewEdit,
  type ReviewedAlbaran,
} from "@/lib/review/reviewed";
import { buildReviewState, suggestSplit } from "@/lib/review/state";
import { blockingIssues, keyedIssues, refusedEdit, reviewAlbaran } from "@/lib/review/validate";
import { albaran, field, FINALIZE_CTX, line, OWN_TAX_ID } from "../extraction/fixtures";

// The second line has no amount printed, so the net total is not cross-checked until a person fills it in.
const original = albaran({
  lines: [line(), line({ lineNumber: 2, description: "BRIDA NYLON 200MM", lineAmount: null, evidence: "BRIDA NYLON 200MM 100 UD" })],
});

/** Applies edits in order and returns the working copy with the audit rows they produce. */
function edit(edits: ReviewEdit[], start: ReviewedAlbaran = toReviewed(original)) {
  let reviewed = start;
  const corrections = [];
  for (const one of edits) {
    const result = applyEdit(original, reviewed, one);
    reviewed = result.reviewed;
    if (result.correction) corrections.push(result.correction);
  }
  return { reviewed, corrections };
}

describe("the reviewer's working copy", () => {
  it("gives every line a stable key the first time it is read, and keeps keys afterwards", () => {
    const reviewed = toReviewed(original);
    expect(reviewed.lines.map((entry) => entry.key)).toEqual(["o0", "o1"]);
    expect(toReviewed(reviewed)).toEqual(reviewed);
    expect(editedPaths(original, reviewed)).toEqual([]);
    expect(() => toReviewed({ nonsense: true })).toThrow();
  });

  it("records a corrected value, keeps where the original was read and trusts the person", () => {
    const { reviewed, corrections } = edit([{ op: "set", path: "albaranNumber", value: " 500124 " }]);
    expect(reviewed.albaranNumber).toEqual({ value: "500124", evidence: "ALBARÁN 500.123", page: 1, confidence: 1 });
    expect(corrections).toEqual([{ fieldPath: "albaranNumber", operation: "update", previousValue: "500123", newValue: "500124" }]);
    expect(editedPaths(original, reviewed)).toEqual(["albaranNumber"]);
    // The extractor's result is never touched.
    expect(original.albaranNumber.value).toBe("500123");
  });

  it("un-edits a field when the original value is put back", () => {
    const { reviewed, corrections } = edit([
      { op: "set", path: "albaranNumber", value: "500124" },
      { op: "set", path: "albaranNumber", value: "500123" },
    ]);
    expect(reviewed.albaranNumber).toEqual(original.albaranNumber);
    expect(editedPaths(original, reviewed)).toEqual([]);
    // Both steps stay in the history.
    expect(corrections.map((entry) => [entry.previousValue, entry.newValue])).toEqual([
      ["500123", "500124"],
      ["500124", "500123"],
    ]);
  });

  it("writes nothing when an edit changes nothing", () => {
    expect(edit([{ op: "set", path: "albaranNumber", value: "500123" }]).corrections).toEqual([]);
    expect(edit([{ op: "set", path: "deliveryDate", value: "" }]).corrections).toEqual([]);
    expect(edit([{ op: "set_transport", present: false }]).corrections).toEqual([]);
  });

  it("empties a field with null, normalizes tax ids and checks dates, numbers and choices", () => {
    const { reviewed } = edit([
      { op: "set", path: "orderNumber", value: null },
      { op: "set", path: "supplierTaxId", value: "b-12.345.674" },
      { op: "set", path: "deliveryDate", value: "2026-05-28" },
      { op: "set", path: "totalAmount", value: "7.03" },
      { op: "set", path: "subtype", value: "B" },
      { op: "set", path: "currency", value: "usd" },
      { op: "set", path: "readability.status", value: "partially_legible" },
    ]);
    expect(reviewed.orderNumber.value).toBeNull();
    expect(reviewed.supplierTaxId.value).toBe("B12345674");
    expect(reviewed.deliveryDate.value).toBe("2026-05-28");
    expect(reviewed.totalAmount.value).toBe("7.03");
    expect(reviewed.subtype).toEqual({ value: "B", reason: original.subtype.reason, confidence: 1 });
    expect(reviewed.currency).toBe("USD");
    expect(reviewed.readability.status).toBe("partially_legible");
    // Normalizing the tax id gave back the original value, so it does not count as edited.
    expect(editedPaths(original, reviewed)).toEqual(["deliveryDate", "orderNumber", "totalAmount", "subtype", "currency", "readability.status"]);

    for (const bad of [
      { op: "set", path: "issueDate", value: "27/05/2026" },
      { op: "set", path: "issueDate", value: "2026-02-30" },
      { op: "set", path: "netAmount", value: "5,81" },
      { op: "set", path: "subtype", value: "Z" },
      { op: "set", path: "currency", value: "euros" },
      { op: "set", path: "readability.status", value: null },
      { op: "set", path: "supplierName", value: ["a"] },
      { op: "set", path: "lines[o0].unit", value: "furlong" },
    ] satisfies ReviewEdit[]) {
      expect(() => edit([bad]), JSON.stringify(bad)).toThrow(EditError);
    }
    for (const unknown of ["documentCount", "reviewerNotes", "transport.carrier", "lines[o9].quantity", "lines[o0].confidence", "lines[o0].evidence"]) {
      expect(() => edit([{ op: "set", path: unknown, value: "x" }]), unknown).toThrow(EditError);
    }
  });

  it("edits line cells, marks the line as the person's and gives it back when undone", () => {
    const { reviewed } = edit([
      { op: "set", path: "lines[o1].quantity", value: "100" },
      { op: "set", path: "lines[o1].unit", value: "unit" },
    ]);
    expect(reviewed.lines[1]).toMatchObject({ key: "o1", quantity: "100", unit: "unit", confidence: 1 });
    expect(reviewed.lines[0]).toEqual({ ...original.lines[0], key: "o0" });
    expect(editedPaths(original, reviewed)).toEqual(["lines[o1].quantity"]);

    const undone = edit([{ op: "set", path: "lines[o1].quantity", value: "3" }], reviewed).reviewed;
    expect(undone.lines[1].confidence).toBe(original.lines[1].confidence);
  });

  it("adds and removes lines, renumbering them and remembering which original line each one is", () => {
    const { reviewed, corrections } = edit([
      { op: "add_line", key: "nabc12345", afterKey: "o0" },
      { op: "set", path: "lines[nabc12345].description", value: "PORTES" },
      { op: "remove_line", key: "o0" },
    ]);
    expect(reviewed.lines.map((entry) => [entry.key, entry.lineNumber, entry.description])).toEqual([
      ["nabc12345", 1, "PORTES"],
      ["o1", 2, "BRIDA NYLON 200MM"],
    ]);
    expect(corrections.map((entry) => [entry.fieldPath, entry.operation])).toEqual([
      ["lines[nabc12345]", "add_row"],
      ["lines[nabc12345].description", "update"],
      ["lines[o0]", "remove_row"],
    ]);
    // The removed line is kept whole in the audit trail, without the internal key.
    expect(corrections[2].previousValue).toEqual(original.lines[0]);
    expect(removedLineCount(original, reviewed)).toBe(1);
    expect(editedPaths(original, reviewed)).toEqual(["lines[nabc12345]", "lines[nabc12345].description"]);
    expect(reviewedAlbaranSchema.safeParse(reviewed).success).toBe(true);

    expect(() => edit([{ op: "add_line", key: "nabc12345", afterKey: null }], reviewed)).toThrow(EditError);
    expect(() => edit([{ op: "remove_line", key: "o0" }], reviewed)).toThrow(EditError);
    expect(() => edit([{ op: "add_line", key: "nzzz99999", afterKey: "o7" }])).toThrow(EditError);
  });

  it("adds an empty transport block, edits it and takes it away again", () => {
    const { reviewed, corrections } = edit([
      { op: "set_transport", present: true },
      { op: "set", path: "transport.carrier", value: "TRANSPORTES EJEMPLO, S.L." },
      { op: "set", path: "transport.referencedAlbaranes", value: [" 500123 ", ""] },
    ]);
    expect(reviewed.transport?.carrier).toEqual({ value: "TRANSPORTES EJEMPLO, S.L.", evidence: null, page: null, confidence: 1 });
    expect(reviewed.transport?.referencedAlbaranes.value).toEqual(["500123"]);
    expect(reviewed.transport?.sender.value).toBeNull();
    expect(corrections[0]).toMatchObject({ fieldPath: "transport", previousValue: null });
    expect(editedPaths(original, reviewed)).toEqual(["transport", "transport.carrier", "transport.referencedAlbaranes"]);

    expect(edit([{ op: "set_transport", present: false }], reviewed).reviewed.transport).toBeNull();
  });
});

describe("validation of a working copy", () => {
  const review = (reviewed: ReviewedAlbaran, originalIssues = reviewAlbaran(original, [], toReviewed(original), FINALIZE_CTX).issues) =>
    reviewAlbaran(original, originalIssues, reviewed, FINALIZE_CTX);

  it("gives the same result as extraction when nothing has been edited", () => {
    const result = review(toReviewed(original));
    expect(result.issues).toEqual([]);
    expect(result.reviewed).toEqual(toReviewed(original));
  });

  it("asks no evidence of what a person typed", () => {
    const { reviewed } = edit([
      { op: "set", path: "albaranNumber", value: "500124" },
      { op: "add_line", key: "nabc12345", afterKey: null },
      { op: "set", path: "lines[nabc12345].quantity", value: "1" },
      { op: "set", path: "lines[nabc12345].unit", value: "haul" },
    ]);
    const result = review(reviewed);
    expect(result.issues.map((issue) => issue.code)).not.toContain("value_not_in_evidence");
    expect(result.issues.map((issue) => issue.code)).not.toContain("missing_evidence");
    expect(result.reviewed.albaranNumber.confidence).toBe(1);
    expect(result.reviewed.lines.map((entry) => entry.key)).toEqual(["o0", "o1", "nabc12345"]);
  });

  it("refuses Acme as the supplier when a person types it, without blanking their text", () => {
    for (const one of [
      { op: "set", path: "supplierTaxId", value: OWN_TAX_ID },
      { op: "set", path: "supplierName", value: "Acme" },
    ] satisfies ReviewEdit[]) {
      const result = review(edit([one]).reviewed);
      const refused = refusedEdit(result.issues);
      expect(refused).toMatchObject({ code: "supplier_is_own_company", severity: "error", path: one.path });
      expect(result.reviewed[one.path as "supplierTaxId" | "supplierName"].value).not.toBeNull();
      expect(blockingIssues(result.issues)).toHaveLength(1);
    }
  });

  it("flags a typed order number that breaks the pattern instead of moving it to the requester", () => {
    const result = review(edit([{ op: "set", path: "orderNumber", value: "VERBAL" }]).reviewed);
    expect(result.reviewed.orderNumber.value).toBe("VERBAL");
    expect(result.reviewed.requester.value).toBeNull();
    expect(result.issues).toEqual([expect.objectContaining({ code: "order_number_pattern_mismatch", path: "orderNumber" })]);
  });

  it("keeps the notes about what the rules fixed at extraction until a person edits that field", () => {
    // As extracted: Acme's CIF was read as the supplier's and dropped.
    const extracted = reviewAlbaran(
      albaran({ supplierTaxId: field(OWN_TAX_ID) }),
      [],
      toReviewed(albaran({ supplierTaxId: field(OWN_TAX_ID) })),
      FINALIZE_CTX,
    );
    expect(extracted.issues).toEqual([expect.objectContaining({ code: "supplier_is_own_company", severity: "warning" })]);

    const stored = albaran({ supplierTaxId: field<string>(null, null, 0) });
    const untouched = reviewAlbaran(stored, extracted.issues, toReviewed(stored), FINALIZE_CTX);
    expect(untouched.issues.map((issue) => issue.code)).toEqual(["supplier_is_own_company"]);

    const corrected = applyEdit(stored, toReviewed(stored), { op: "set", path: "supplierTaxId", value: "B12345674" }).reviewed;
    expect(reviewAlbaran(stored, extracted.issues, corrected, FINALIZE_CTX).issues).toEqual([]);
  });

  it("rechecks the arithmetic after a correction and points line issues at the line, not its position", () => {
    const { reviewed } = edit([
      { op: "remove_line", key: "o0" },
      { op: "set", path: "lines[o1].lineAmount", value: "9.99" },
    ]);
    const state = buildReviewState(original, [], reviewed, 4, FINALIZE_CTX);
    expect(state.storedIssues.map((issue) => issue.path)).toContain("lines.0.lineAmount");
    expect(state.issues.map((issue) => issue.path)).toContain("lines[o1].lineAmount");
    expect(state.issues.map((issue) => issue.code)).toContain("net_amount_mismatch");
    expect(state).toMatchObject({ revision: 4, removedLines: 1, edited: ["lines[o1].lineAmount"] });
    expect(keyedIssues([{ code: "no_lines", severity: "warning", path: "lines" }], reviewed)[0].path).toBe("lines");
  });
});

describe("comparing two extractions", () => {
  it("lists the fields that differ and the lines only one of them has", () => {
    const other = albaran({
      albaranNumber: field("500128"),
      subtype: { value: "B", reason: null, confidence: 0.6 },
      lines: [line({ quantity: "30" })],
    });
    expect(compareExtractions(original, original)).toEqual([]);
    // The same number printed with more zeros is not a difference; a document number that looks like one is.
    expect(compareExtractions(original, albaran({ lines: [line({ quantity: "3.00", unitPrice: "4.3" }), original.lines[1]] }))).toEqual([]);
    expect(compareExtractions(albaran({ albaranNumber: field("500.120") }), albaran({ albaranNumber: field("500.12") }))).toHaveLength(1);
    expect(compareExtractions(original, other)).toEqual([
      { target: { kind: "subtype" }, left: "A", right: "B" },
      { target: { kind: "header", field: "albaranNumber" }, left: "500123", right: "500128" },
      { target: { kind: "cell", line: 1, cell: "quantity" }, left: "3", right: "30" },
      { target: { kind: "line", line: 2 }, left: "BRIDA NYLON 200MM", right: null },
    ]);
  });
});

describe("gold set", () => {
  it("proposes the test split for the most recent documents", () => {
    expect(suggestSplit("2026-08-01", "2026-08-01")).toBe("test");
    expect(suggestSplit("2026-07-31", "2026-08-01")).toBe("dev");
    expect(suggestSplit(null, "2026-08-01")).toBeNull();
    expect(suggestSplit("2026-09-10", null)).toBeNull();
  });
});

describe("Spanish labels", () => {
  it("names every field that can be edited", () => {
    for (const name of ALBARAN_HEADER_FIELDS) expect(es.headerField[name], name).toBeTruthy();
    for (const name of TRANSPORT_FIELDS) expect(es.transportField[name], name).toBeTruthy();
    for (const cell of LINE_CELLS) expect(es.lineCell[cell], cell).toBeTruthy();
  });
});
