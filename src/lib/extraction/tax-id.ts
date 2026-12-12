/**
 * Spanish tax ids (NIF of people, NIE of foreigners, CIF of companies).
 * Used to normalize what a model read and to flag ids whose control
 * character does not match, which usually means a misread digit.
 */

/** Uppercase, no spaces, dots, dashes or slashes; drops an "ES" VAT prefix. */
export function normalizeTaxId(raw: string): string {
  const compact = raw.toUpperCase().replace(/[\s.\-/]/g, "");
  return /^ES[0-9A-Z]{9}$/.test(compact) ? compact.slice(2) : compact;
}

const DNI_LETTERS = "TRWAGMYFPDXBNJZSQVHLCKE";
const CIF_CONTROL_LETTERS = "JABCDEFGHI";

function validDniLike(digits: string, letter: string): boolean {
  return DNI_LETTERS[Number(digits) % 23] === letter;
}

function validCif(id: string): boolean {
  const kind = id[0];
  const body = id.slice(1, 8);
  const control = id[8];
  let sum = 0;
  for (let i = 0; i < body.length; i += 1) {
    const digit = Number(body[i]);
    if (i % 2 === 0) {
      const doubled = digit * 2;
      sum += Math.floor(doubled / 10) + (doubled % 10);
    } else {
      sum += digit;
    }
  }
  const check = (10 - (sum % 10)) % 10;
  const asLetter = CIF_CONTROL_LETTERS[check];
  // Some entity types must use a letter, some a digit; others accept either.
  if ("PQRSNW".includes(kind)) return control === asLetter;
  if ("ABEH".includes(kind)) return control === String(check);
  return control === String(check) || control === asLetter;
}

export type TaxIdKind = "dni" | "nie" | "cif";

/** Classifies a normalized id, or returns null when it has no valid shape. */
export function taxIdKind(id: string): TaxIdKind | null {
  if (/^\d{8}[A-Z]$/.test(id)) return "dni";
  if (/^[XYZ]\d{7}[A-Z]$/.test(id)) return "nie";
  if (/^[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]$/.test(id)) return "cif";
  return null;
}

/** True when a normalized id has a valid shape and control character. */
export function isValidSpanishTaxId(id: string): boolean {
  switch (taxIdKind(id)) {
    case "dni":
      return validDniLike(id.slice(0, 8), id[8]);
    case "nie": {
      const prefix = String("XYZ".indexOf(id[0]));
      return validDniLike(prefix + id.slice(1, 8), id[8]);
    }
    case "cif":
      return validCif(id);
    default:
      return false;
  }
}
