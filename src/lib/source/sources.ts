/**
 * Where each extracted field sits on the pages of its document, worked out
 * from the field's source text and the words read from each page. Fields
 * whose text cannot be placed are simply absent: the screen then falls back
 * to showing the page and the text.
 */
import { z } from "zod";
import { ALBARAN_HEADER_FIELDS, TRANSPORT_FIELDS } from "@/lib/extraction/schema/albaran";
import { linePath, type ReviewedAlbaran } from "@/lib/review/reviewed";
import { locateText, type Box, type PageWord } from "./locate";

export interface SourceBox extends Box {
  /** Page number as stored (`document_pages.page_number`). */
  page: number;
}

/** Field path ("supplierName", "transport.carrier", "lines[o3]") → where it is on the pages. */
export type SourceMap = Record<string, SourceBox[]>;

export interface PageWords {
  number: number;
  words: readonly PageWord[];
}

const fraction = z.number().min(0).max(1);
const wordsSchema = z.array(z.object({ text: z.string(), x: fraction, y: fraction, w: fraction, h: fraction }));

/** Words as stored in `document_pages.words`. Null when the page has none or they are not in the expected shape. */
export function parsePageWords(stored: unknown): PageWord[] | null {
  if (stored === null || stored === undefined) return null;
  const parsed = wordsSchema.safeParse(stored);
  return parsed.success && parsed.data.length > 0 ? parsed.data : null;
}

export function locateSources(reviewed: ReviewedAlbaran, pages: readonly PageWords[]): SourceMap {
  const sources: SourceMap = {};
  if (pages.length === 0) return sources;

  const place = (path: string, evidence: string | null, page: number | null) => {
    if (!evidence) return;
    // The extractor says which page it read the value on; without that, look on every page.
    const candidates = page === null ? pages : pages.filter((candidate) => candidate.number === page);
    for (const candidate of candidates) {
      const boxes = locateText(candidate.words, evidence);
      if (boxes) {
        sources[path] = boxes.map((box) => ({ ...box, page: candidate.number }));
        return;
      }
    }
  };

  for (const name of ALBARAN_HEADER_FIELDS) place(name, reviewed[name].evidence, reviewed[name].page);
  if (reviewed.transport) {
    for (const name of TRANSPORT_FIELDS) place(`transport.${name}`, reviewed.transport[name].evidence, reviewed.transport[name].page);
  }
  for (const line of reviewed.lines) place(linePath(line.key), line.evidence, line.page);
  return sources;
}
