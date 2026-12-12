/**
 * Building blocks shared by every extraction schema.
 *
 * These Zod schemas are the single source of truth: the JSON Schema sent to a
 * model is generated from them, and every model answer is validated against
 * them. Descriptions are written for the model.
 */
import { z } from "zod";

/** Decimal number written with a dot and no thousands separator. Never a float. */
export const DECIMAL_PATTERN = /^-?\d+(\.\d+)?$/;

export const decimalString = z
  .string()
  .regex(DECIMAL_PATTERN, "Must be a decimal number with a dot and no thousands separator, e.g. 1234.56")
  .describe("Decimal number with a dot and no thousands separator, e.g. 1234.56 or 3.5");

export const isoDate = z.iso.date().describe("Date as YYYY-MM-DD");

// Evidence, page and confidence appear on every field. Their meaning is
// explained once in the prompt's core rules instead of being repeated dozens
// of times in the schema, which keeps the schema (and every request) small.

/** From 0 to 1: how sure the reader is that the value (or its absence) is right. */
export const confidence = z.number().min(0).max(1);

/** 1-based number of the page image where the evidence is. */
export const pageNumber = z.number().int().min(1);

/** Exact text from the document that supports the value, as written. */
export const evidenceText = z.string();

/**
 * A value read from the document, with where it was read and how sure the
 * reader is. `value: null` means "not in the document" and is a valid answer.
 */
export function evidencedField<T extends z.ZodType>(value: T, description: string) {
  return z
    .object({
      value: value.nullable(),
      evidence: evidenceText.nullable(),
      page: pageNumber.nullable(),
      confidence,
    })
    .describe(description);
}

export type EvidencedField<T> = {
  value: T | null;
  evidence: string | null;
  page: number | null;
  confidence: number;
};
