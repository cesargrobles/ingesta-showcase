/**
 * Finds where on a page a piece of text was read, given the words of the page
 * and their positions (from an OCR pass, a PDF text layer, or an extractor
 * that reports geometry).
 *
 * The text to find is the "evidence" of an extracted field: the label and the
 * value as written, or a whole table row. Its words need not be next to each
 * other in reading order (a label can sit in one cell and its value in
 * another), so matching is spatial: every word of the page that looks like a
 * word of the evidence is a candidate, and the answer is the group of
 * candidates, one per evidence word, that covers most of the evidence while
 * staying closest together.
 *
 * A result is only returned when most of the text was really found, so a
 * highlight on the page means "this text is here", never a guess.
 */

/** A word on a page. Coordinates are fractions (0–1) of the upright page image, origin at the top left. */
export interface PageWord {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A rectangle on a page, in the same coordinates as PageWord. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Share of the evidence (by characters) that must be found for the match to count. */
const MIN_COVERAGE = 0.6;
/** A match made of fewer characters than this says too little to be trusted. */
const MIN_MATCHED_CHARS = 3;
/** How far from the anchor word another word of the same evidence may be, as fractions of the page. */
const MAX_DX = 0.6;
const MAX_DY = 0.045;
/** Vertical distance counts more than horizontal: text runs in lines. */
const DY_WEIGHT = 8;

/** Letters and digits only, upper case, without accents: what survives OCR and re-typing. */
export function normalizeToken(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "");
}

function editDistance(a: string, b: string, limit: number): number {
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

/**
 * How many characters of an evidence word a page word accounts for (0 = not a
 * match). Short words must match exactly; longer ones may differ by a
 * character or two, or be glued to a neighbour, as OCR often does.
 */
function matchedChars(evidence: string, word: string): number {
  if (evidence === word) return evidence.length;
  const shorter = Math.min(evidence.length, word.length);
  if (shorter >= 4 && (evidence.includes(word) || word.includes(evidence))) return shorter;
  if (evidence.length >= 5) {
    const limit = evidence.length >= 9 ? 2 : 1;
    let distance = editDistance(evidence, word, limit);
    // A page word that swallowed its neighbour: compare against each stretch of it of the evidence's length.
    for (let start = 0; distance > limit && start + evidence.length <= word.length; start += 1) {
      distance = Math.min(distance, editDistance(evidence, word.slice(start, start + evidence.length), limit));
    }
    if (distance <= limit) return evidence.length - distance;
  }
  return 0;
}

interface Candidate {
  /** Index into the page words. */
  word: number;
  chars: number;
  cx: number;
  cy: number;
}

/**
 * Indexes of the page words that carry `text`, or null when too little of it
 * is on the page. The same page word is never used for two evidence words.
 */
export function findWords(words: readonly PageWord[], text: string): number[] | null {
  const tokens = text.split(/\s+/).map(normalizeToken).filter(Boolean);
  const total = tokens.reduce((sum, token) => sum + token.length, 0);
  if (total < MIN_MATCHED_CHARS) return null;

  const normalized = words.map((word) => normalizeToken(word.text));
  const candidates: Candidate[][] = tokens.map((token) => {
    const found: Candidate[] = [];
    normalized.forEach((word, index) => {
      if (!word) return;
      const chars = matchedChars(token, word);
      if (chars > 0) found.push({ word: index, chars, cx: words[index].x + words[index].w / 2, cy: words[index].y + words[index].h / 2 });
    });
    return found;
  });

  let best: { chars: number; spread: number; words: number[] } | null = null;
  // Every candidate of every evidence word takes a turn as the anchor the others gather around.
  candidates.forEach((anchors, anchorToken) => {
    for (const anchor of anchors) {
      const used = new Set<number>([anchor.word]);
      let chars = anchor.chars;
      let spread = 0;
      candidates.forEach((options, token) => {
        if (token === anchorToken) return;
        let nearest: Candidate | null = null;
        let nearestDistance = Infinity;
        for (const option of options) {
          if (used.has(option.word)) continue;
          const dx = Math.abs(option.cx - anchor.cx);
          const dy = Math.abs(option.cy - anchor.cy);
          if (dx > MAX_DX || dy > MAX_DY) continue;
          // A closer match wins; between equally close ones, the better match.
          const distance = dx + dy * DY_WEIGHT - option.chars * 1e-6;
          if (distance < nearestDistance) {
            nearest = option;
            nearestDistance = distance;
          }
        }
        if (nearest) {
          used.add(nearest.word);
          chars += nearest.chars;
          spread += nearestDistance;
        }
      });
      if (!best || chars > best.chars || (chars === best.chars && spread < best.spread)) {
        best = { chars, spread, words: [...used] };
      }
    }
  });

  const found = best as { chars: number; spread: number; words: number[] } | null;
  if (!found || found.chars < MIN_MATCHED_CHARS || found.chars / total < MIN_COVERAGE) return null;
  return found.words.sort((a, b) => a - b);
}

/**
 * Rectangles that cover the given words: one per stretch of words on the same
 * line, so a table row gets one box and a label far from its value gets two.
 */
export function boxesAround(words: readonly PageWord[]): Box[] {
  const sorted = [...words].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2) || a.x - b.x);
  const lines: PageWord[][] = [];
  for (const word of sorted) {
    const line = lines[lines.length - 1];
    const centre = word.y + word.h / 2;
    // Same line when the centre falls inside the vertical extent of the line so far.
    if (line && centre >= Math.min(...line.map((w) => w.y)) && centre <= Math.max(...line.map((w) => w.y + w.h))) line.push(word);
    else lines.push([word]);
  }

  const boxes: Box[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
    let run: PageWord[] = [];
    const flush = () => {
      if (run.length === 0) return;
      const x = Math.min(...run.map((w) => w.x));
      const y = Math.min(...run.map((w) => w.y));
      boxes.push({ x, y, w: Math.max(...run.map((w) => w.x + w.w)) - x, h: Math.max(...run.map((w) => w.y + w.h)) - y });
      run = [];
    };
    for (const word of line) {
      const previous = run[run.length - 1];
      // A gap wider than a few characters starts a new box. Heights are the yardstick because they do not depend on word length.
      if (previous && word.x - (previous.x + previous.w) > Math.max(previous.h, word.h) * 4) flush();
      run.push(word);
    }
    flush();
  }
  return boxes;
}

/** Where `text` is on the page, as boxes, or null when it cannot be placed with confidence. */
export function locateText(words: readonly PageWord[], text: string | null | undefined): Box[] | null {
  if (!text || words.length === 0) return null;
  const found = findWords(words, text);
  return found ? boxesAround(found.map((index) => words[index])) : null;
}
