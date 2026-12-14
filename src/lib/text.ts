/**
 * Comparing text that was read twice (by OCR and by a model, or by two
 * models): what counts as "the same" once case, accents, punctuation and the
 * odd misread character are set aside.
 */

/** Letters and digits only, upper case, without accents: what survives OCR and re-typing. */
export function normalizeToken(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "");
}

/**
 * Number of single-character edits between two strings. With `limit`, it
 * stops early and returns `limit + 1` as soon as the distance must exceed it.
 */
export function editDistance(a: string, b: string, limit = Infinity): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      best = Math.min(best, current[j]);
    }
    if (best > limit) return limit + 1;
    previous = current;
  }
  return previous[b.length];
}

/** From 0 (nothing in common) to 1 (same letters and digits), by edit distance over the longer text. */
export function similarity(a: string, b: string): number {
  const left = normalizeToken(a);
  const right = normalizeToken(b);
  const longest = Math.max(left.length, right.length);
  if (longest === 0) return 1;
  return 1 - editDistance(left, right) / longest;
}
