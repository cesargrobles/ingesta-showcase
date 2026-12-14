/**
 * Word positions from Tesseract, running locally as WebAssembly in a worker
 * thread: no page ever leaves the machine and nothing is downloaded at run
 * time (the Spanish language data ships as an npm package).
 *
 * It reads printed text well and handwriting or very faint scans badly. That
 * is fine for its job here: a field is only highlighted on the page when its
 * source text is really found among these words.
 */
import path from "node:path";
import { createWorker, OEM, type Block } from "tesseract.js";
import type { PageImage } from "@/lib/extraction/types";
import { normalizeToken, type PageWord } from "./locate";
import type { WordReader } from "./word-reader";

const LANGUAGE = "spa";
/** Folder inside the language package: the compact model for the neural engine. */
const LANGUAGE_DATA_VARIANT = "4.0.0_best_int";
/** Below this (0–100) a "word" is usually a smudge, a stamp or a table border. */
const MIN_WORD_CONFIDENCE = 30;

/**
 * Folder of the language data on disk. Resolved from the working directory at
 * run time, through a require that bundlers do not rewrite (inside a bundled
 * server a static resolve returns a module id, not a path).
 */
function languageDataDir(): string {
  const { createRequire } = process.getBuiltinModule("node:module");
  const runtimeRequire = createRequire(path.join(process.cwd(), "package.json"));
  const root = path.dirname(runtimeRequire.resolve(`@tesseract.js-data/${LANGUAGE}/package.json`));
  return path.join(root, LANGUAGE_DATA_VARIANT);
}

const clamp = (value: number) => Math.min(1, Math.max(0, Math.round(value * 10_000) / 10_000));

/** Flattens Tesseract's blocks → paragraphs → lines → words into page words with fractional coordinates. */
export function wordsFromBlocks(blocks: readonly Block[] | null, widthPx: number, heightPx: number): PageWord[] {
  const words: PageWord[] = [];
  for (const block of blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        for (const word of line.words) {
          if (word.confidence < MIN_WORD_CONFIDENCE || normalizeToken(word.text) === "") continue;
          const { x0, y0, x1, y1 } = word.bbox;
          if (x1 <= x0 || y1 <= y0) continue;
          words.push({
            text: word.text,
            x: clamp(x0 / widthPx),
            y: clamp(y0 / heightPx),
            w: clamp((x1 - x0) / widthPx),
            h: clamp((y1 - y0) / heightPx),
          });
        }
      }
    }
  }
  return words;
}

export class TesseractWordReader implements WordReader {
  readonly id = "tesseract";

  async readPages(pages: readonly PageImage[], options: { signal?: AbortSignal } = {}): Promise<PageWord[][]> {
    if (pages.length === 0) return [];
    const worker = await createWorker(LANGUAGE, OEM.LSTM_ONLY, {
      langPath: languageDataDir(),
      gzip: true,
      // Read the packaged data as it is; write nothing to disk (it may be read-only).
      cacheMethod: "none",
    });
    try {
      const result: PageWord[][] = [];
      for (const page of pages) {
        options.signal?.throwIfAborted();
        const { data } = await worker.recognize(page.data, {}, { blocks: true });
        result.push(wordsFromBlocks(data.blocks, page.widthPx, page.heightPx));
      }
      return result;
    } finally {
      await worker.terminate();
    }
  }
}
