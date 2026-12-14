/**
 * Deterministic rules applied to every albarán extraction, whatever extractor
 * produced it (LLM, LlamaParse, local pipeline). They fix what can be fixed
 * safely, flag the rest, and never add a value that was not read.
 *
 *   - Acme's own tax id is never kept as the supplier.
 *   - A person's name in the order number field becomes the requester.
 *   - Order number and obra are checked against the configured patterns.
 *   - Tax ids are normalized and their control character checked.
 *   - Dates in the future or too old, line arithmetic and net total are checked.
 *   - S vs C: a carta de porte hired by Acme cannot be subtype C.
 *   - A value without evidence, or not found in its own evidence, is flagged
 *     and its confidence capped.
 *
 * The same rules check a reviewer's working copy. What a person typed is
 * never moved or blanked and needs no evidence (see `humanPaths`).
 */
import Decimal from "decimal.js";
import type { AppSettings } from "@/lib/config/settings";
import type { ValidationIssue, IssueCode, IssueSeverity } from "@/lib/extraction/issues";
import type { EvidencedField } from "@/lib/extraction/schema/fields";
import {
  ALBARAN_HEADER_FIELDS,
  TRANSPORT_FIELDS,
  type AlbaranExtraction,
} from "@/lib/extraction/schema/albaran";
import { isValidSpanishTaxId, normalizeTaxId } from "@/lib/extraction/tax-id";

export interface FinalizeContext {
  settings: Pick<AppSettings, "patterns" | "validation">;
  /** Tax ids of Acme entities (any format; normalized here). */
  ownTaxIds: readonly string[];
  /** Today as YYYY-MM-DD, passed in so results are reproducible. */
  today: string;
  /**
   * Paths whose value was typed by a reviewer ("supplierName",
   * "transport.carrier", "lines.2" for a whole line). Their values are checked
   * but never changed, and they need no evidence: the person is the source.
   */
  humanPaths?: ReadonlySet<string>;
}

export interface FinalizedAlbaran {
  data: AlbaranExtraction;
  issues: ValidationIssue[];
  /** 0–1 summary used to sort and colour documents. Capped when an error is raised. */
  overallConfidence: number;
}

/** Confidence given to a value that lacks evidence or contradicts it. */
const UNSUPPORTED_VALUE_CONFIDENCE = 0.5;
/** Overall confidence cap when any error-level issue is raised. */
const ERROR_CONFIDENCE_CAP = 0.5;

/** Fields whose value must appear, letters and digits only, inside their evidence. */
const VERBATIM_FIELDS = new Set(["supplierTaxId", "customerTaxId", "albaranNumber", "orderNumber", "obra"]);
const VERBATIM_TRANSPORT_FIELDS = new Set(["hiredByTaxId", "carrierTaxId"]);

/** Matches the ways Acme's name is printed when no tax id is shown. */
const OWN_NAME = /\bacme\b|aplicaciones\s+de\s+catenaria/i;

type AnyField = EvidencedField<unknown>;

const alnum = (value: string) => value.toUpperCase().replace(/[^0-9A-Z]/g, "");

function emptyField(field: AnyField): void {
  field.value = null;
  field.evidence = null;
  field.page = null;
  field.confidence = 0;
}

function yearsBefore(isoDay: string, years: number): string {
  const [year, month, day] = isoDay.split("-");
  return `${String(Number(year) - years).padStart(4, "0")}-${month}-${day}`;
}

export function finalizeAlbaran(input: AlbaranExtraction, ctx: FinalizeContext): FinalizedAlbaran {
  const data: AlbaranExtraction = structuredClone(input);
  const issues: ValidationIssue[] = [];
  const add = (code: IssueCode, severity: IssueSeverity, path: string, params?: ValidationIssue["params"]) =>
    issues.push(params ? { code, severity, path, params } : { code, severity, path });

  const human = ctx.humanPaths ?? new Set<string>();
  const ownIds = new Set(ctx.ownTaxIds.map(normalizeTaxId));
  const tolerance = new Decimal(ctx.settings.validation.amountTolerance);

  // --- Readability and document boundaries ---------------------------------
  if (data.readability.status === "illegible") add("illegible", "error", "readability");
  if (data.readability.status === "partially_legible") add("partially_legible", "warning", "readability");
  if (data.documentCount > 1) add("multiple_documents", "warning", "documentCount", { count: data.documentCount });

  // --- Tax ids ---------------------------------------------------------------
  const taxIdFields: [string, AnyField][] = [
    ["supplierTaxId", data.supplierTaxId],
    ["customerTaxId", data.customerTaxId],
  ];
  if (data.transport) {
    taxIdFields.push(["transport.hiredByTaxId", data.transport.hiredByTaxId]);
    taxIdFields.push(["transport.carrierTaxId", data.transport.carrierTaxId]);
  }
  for (const [path, field] of taxIdFields) {
    if (typeof field.value !== "string") continue;
    const normalized = normalizeTaxId(field.value);
    field.value = normalized;
    // Only Spanish-shaped ids are checked; foreign VAT numbers are left alone.
    if (/^[0-9A-Z]{9}$/.test(normalized) && !isValidSpanishTaxId(normalized)) {
      add("tax_id_invalid", "warning", path);
    }
  }

  // Acme is never the supplier. A value read by the extractor is dropped; a
  // value typed by a person is reported as an error and left for them to fix.
  const rejectOwnCompany = (path: "supplierTaxId" | "supplierName") => {
    if (human.has(path)) {
      add("supplier_is_own_company", "error", path);
    } else {
      emptyField(data[path]);
      add("supplier_is_own_company", "warning", path);
    }
  };
  if (data.supplierTaxId.value && ownIds.has(data.supplierTaxId.value)) rejectOwnCompany("supplierTaxId");
  if (data.supplierName.value && OWN_NAME.test(data.supplierName.value)) rejectOwnCompany("supplierName");
  if (!data.supplierName.value && !data.supplierTaxId.value) add("supplier_missing", "warning", "supplierName");

  // --- Order number, requester, obra ----------------------------------------
  const order = data.orderNumber.value?.trim() ?? null;
  if (order && !/\d/.test(order) && !human.has("orderNumber")) {
    // A name where the order number goes is the person who ordered.
    if (!data.requester.value) data.requester = { ...data.orderNumber, value: order };
    emptyField(data.orderNumber);
    add("order_number_moved_to_requester", "info", "orderNumber");
  } else if (order && !new RegExp(ctx.settings.patterns.orderNumber).test(order)) {
    add("order_number_pattern_mismatch", "warning", "orderNumber", { pattern: ctx.settings.patterns.orderNumber });
  }

  const obra = data.obra.value?.trim() ?? null;
  if (obra && !new RegExp(ctx.settings.patterns.obra).test(obra)) {
    add("obra_pattern_mismatch", "warning", "obra", { pattern: ctx.settings.patterns.obra });
  }

  // --- Dates -----------------------------------------------------------------
  const oldest = yearsBefore(ctx.today, ctx.settings.validation.maxDocumentAgeYears);
  const checkDate = (path: string, value: string | null) => {
    if (!value) return;
    if (value > ctx.today) add("date_in_future", "warning", path);
    else if (value < oldest) add("date_too_old", "warning", path, { years: ctx.settings.validation.maxDocumentAgeYears });
  };
  checkDate("issueDate", data.issueDate.value);
  checkDate("deliveryDate", data.deliveryDate.value);
  if (data.transport) {
    checkDate("transport.loadingDate", data.transport.loadingDate.value);
    checkDate("transport.unloadingDate", data.transport.unloadingDate.value);
  }

  // --- Subtype ---------------------------------------------------------------
  const subtype = data.subtype.value;
  if (!subtype) add("subtype_missing", "warning", "subtype");
  if (subtype === "C") {
    if (!data.transport) {
      add("transport_missing", "warning", "transport");
    } else {
      const hirerId = data.transport.hiredByTaxId.value;
      const hirerName = data.transport.hiredBy.value;
      if ((hirerId && ownIds.has(hirerId)) || (hirerName && OWN_NAME.test(hirerName))) {
        // Acme hiring the carrier makes it a service of ours (S), not the supplier's transport (C).
        add("subtype_c_hired_by_own_company", "error", "subtype");
      }
    }
  }

  // --- Lines and amounts -------------------------------------------------------
  if (data.lines.length === 0 && subtype !== "C") add("no_lines", "warning", "lines");

  let sum = new Decimal(0);
  let allLinesHaveAmount = data.lines.length > 0;
  // Many suppliers print no unit at all; one issue for the document, not one per line.
  const linesWithoutUnit: number[] = [];
  data.lines.forEach((line, index) => {
    const path = `lines.${index}`;
    if (line.quantity === null) add("line_missing_quantity", "warning", `${path}.quantity`);
    if (line.unit === null) linesWithoutUnit.push(line.lineNumber);
    if (!line.evidence && !human.has(path)) {
      add("missing_evidence", "warning", path);
      line.confidence = Math.min(line.confidence, UNSUPPORTED_VALUE_CONFIDENCE);
    }

    if (line.lineAmount === null) {
      allLinesHaveAmount = false;
    } else {
      sum = sum.plus(line.lineAmount);
    }
    if (line.quantity !== null && line.unitPrice !== null && line.lineAmount !== null) {
      const discount = new Decimal(line.discountPercent ?? "0");
      const expected = new Decimal(line.quantity)
        .times(line.unitPrice)
        .times(new Decimal(100).minus(discount).dividedBy(100))
        .toDecimalPlaces(2);
      if (expected.minus(line.lineAmount).abs().greaterThan(tolerance)) {
        add("line_amount_mismatch", "warning", `${path}.lineAmount`, { expected: expected.toFixed(2) });
      }
    }
  });
  if (linesWithoutUnit.length > 0) {
    add("line_missing_unit", "warning", "lines", { count: linesWithoutUnit.length, lines: linesWithoutUnit.join(", ") });
  }
  if (allLinesHaveAmount && data.netAmount.value !== null) {
    if (sum.minus(data.netAmount.value).abs().greaterThan(tolerance)) {
      add("net_amount_mismatch", "warning", "netAmount", { expected: sum.toFixed(2) });
    }
  }

  // --- Evidence ----------------------------------------------------------------
  const checkEvidence = (path: string, field: AnyField, verbatim: boolean) => {
    const hasValue = Array.isArray(field.value) ? field.value.length > 0 : field.value !== null;
    if (!hasValue || human.has(path)) return;
    if (!field.evidence) {
      add("missing_evidence", "warning", path);
      field.confidence = Math.min(field.confidence, UNSUPPORTED_VALUE_CONFIDENCE);
      return;
    }
    if (verbatim && typeof field.value === "string" && !alnum(field.evidence).includes(alnum(field.value))) {
      add("value_not_in_evidence", "warning", path);
      field.confidence = Math.min(field.confidence, UNSUPPORTED_VALUE_CONFIDENCE);
    }
  };
  for (const name of ALBARAN_HEADER_FIELDS) {
    checkEvidence(name, data[name] as AnyField, VERBATIM_FIELDS.has(name));
  }
  if (data.transport) {
    for (const name of TRANSPORT_FIELDS) {
      checkEvidence(`transport.${name}`, data.transport[name] as AnyField, VERBATIM_TRANSPORT_FIELDS.has(name));
    }
  }

  return { data, issues, overallConfidence: overallConfidence(data, issues) };
}

/**
 * Mean confidence of what decides whether a document is usable: supplier,
 * albarán number, date and lines. Zero when illegible; capped on errors.
 */
function overallConfidence(data: AlbaranExtraction, issues: ValidationIssue[]): number {
  if (data.readability.status === "illegible") return 0;

  const supplier = Math.max(
    data.supplierTaxId.value ? data.supplierTaxId.confidence : 0,
    data.supplierName.value ? data.supplierName.confidence : 0,
  );
  const lines =
    data.lines.length > 0
      ? data.lines.reduce((total, line) => total + line.confidence, 0) / data.lines.length
      : data.subtype.value === "C"
        ? data.subtype.confidence
        : 0;
  const parts = [supplier, data.albaranNumber.confidence, data.issueDate.confidence, lines];
  let score = parts.reduce((total, part) => total + part, 0) / parts.length;

  if (issues.some((issue) => issue.severity === "error")) score = Math.min(score, ERROR_CONFIDENCE_CAP);
  return Math.round(score * 1000) / 1000;
}
