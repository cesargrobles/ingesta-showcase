/**
 * Validation issues raised after extraction. Codes are stored in English
 * (in `extractions.validation_results`) and shown in Spanish through
 * `es.validationIssue`. A test keeps the two lists in sync.
 */
export const ISSUE_SEVERITIES = ["error", "warning", "info"] as const;
export type IssueSeverity = (typeof ISSUE_SEVERITIES)[number];

export const ISSUE_CODES = [
  // Readability and document boundaries
  "illegible",
  "partially_legible",
  "multiple_documents",
  // Supplier
  "supplier_is_own_company",
  "supplier_missing",
  "tax_id_invalid",
  // Classification
  "subtype_missing",
  "subtype_c_hired_by_own_company",
  "transport_missing",
  // Acme references
  "order_number_moved_to_requester",
  "order_number_pattern_mismatch",
  "obra_pattern_mismatch",
  // Dates
  "date_in_future",
  "date_too_old",
  // Lines and amounts
  "no_lines",
  "line_missing_quantity",
  "line_missing_unit",
  "line_amount_mismatch",
  "net_amount_mismatch",
  // Evidence
  "missing_evidence",
  "value_not_in_evidence",
  // Consensus between two extractors
  "consensus_mismatch",
  "consensus_line_unmatched",
  "consensus_extra_lines",
  "consensus_unavailable",
] as const;
export type IssueCode = (typeof ISSUE_CODES)[number];

export interface ValidationIssue {
  code: IssueCode;
  severity: IssueSeverity;
  /** Dotted path into the extraction, e.g. "supplierTaxId" or "lines.3.quantity". Empty for the whole document. */
  path: string;
  /** Values for the message. Never document content beyond what the field itself shows. */
  params?: Record<string, string | number>;
}
