/**
 * Reads the words of a page and where each one is. This is not extraction:
 * the extractor decides what the fields are. The words only serve to point at
 * the place on the page where a value was read, so a failure here never stops
 * a document.
 *
 * The contract is small so the source can change: a local OCR engine today, a
 * PDF text layer or an extractor that reports positions tomorrow.
 */
import type { WordReaderId } from "@/lib/config/settings";
import type { PageImage } from "@/lib/extraction/types";
import type { PageWord } from "./locate";
import { TesseractWordReader } from "./tesseract-reader";

export interface WordReader {
  readonly id: string;
  /**
   * The words of each page, in the order the pages are given. Coordinates are
   * fractions of that page's image, which must already be upright.
   */
  readPages(pages: readonly PageImage[], options?: { signal?: AbortSignal }): Promise<PageWord[][]>;
}

/** The reader chosen in settings, or null when locating text is turned off. */
export function createWordReader(id: WordReaderId): WordReader | null {
  switch (id) {
    case "none":
      return null;
    case "tesseract":
      return new TesseractWordReader();
  }
}
