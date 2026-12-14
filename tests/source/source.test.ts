import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { toReviewed } from "@/lib/review/reviewed";
import { boxesAround, findWords, locateText, normalizeToken, type PageWord } from "@/lib/source/locate";
import { locateSources, parsePageWords } from "@/lib/source/sources";
import { TesseractWordReader, wordsFromBlocks } from "@/lib/source/tesseract-reader";
import { albaran, field, line } from "../extraction/fixtures";

/**
 * Lays words out like a page: each entry is a row of text at a height, with
 * words placed left to right from `x`. Units are fractions of the page.
 */
function page(rows: { y: number; x?: number; text: string; gapAfter?: Record<number, number> }[]): PageWord[] {
  const words: PageWord[] = [];
  for (const row of rows) {
    let x = row.x ?? 0.1;
    row.text.split(" ").forEach((text, index) => {
      const w = text.length * 0.01;
      words.push({ text, x, y: row.y, w, h: 0.012 });
      x += w + (row.gapAfter?.[index] ?? 0.008);
    });
  }
  return words;
}

const textOf = (words: PageWord[], found: number[] | null) => found?.map((index) => words[index].text).join(" ") ?? null;

describe("finding text on a page", () => {
  it("compares words by their letters and digits only", () => {
    expect(normalizeToken("Albarán:")).toBe("ALBARAN");
    expect(normalizeToken("500.123")).toBe("500123");
    expect(normalizeToken("B-22222228")).toBe("B22222228");
    expect(normalizeToken("—")).toBe("");
  });

  const sheet = page([
    { y: 0.05, text: "SUMINISTROS EJEMPLO, S.L." },
    { y: 0.07, text: "CIF: B-12345674" },
    { y: 0.2, text: "ALBARÁN" },
    { y: 0.3, text: "2000000016 REF 77016 ML TUBO HELIPLAST Nº 16 GRIS 50,00 4,192 60 83,84" },
    { y: 0.32, text: "2000000036 REF 77036 ML TUBO HELIPLAST Nº 36 GRIS 25,00 10,501 60 105,01" },
    // A label in one cell and its value in the next, far to the right.
    { y: 0.8, text: "ALBARÁN 500.123", gapAfter: { 0: 0.2 } },
    { y: 0.8, x: 0.6, text: "FECHA 27/05/26" },
  ]);

  it("finds a phrase where it is written", () => {
    expect(textOf(sheet, findWords(sheet, "CIF: B-12345674"))).toBe("CIF: B-12345674");
    expect(locateText(sheet, "CIF: B-12345674")).toEqual([
      { x: 0.1, y: 0.07, w: expect.closeTo(0.04 + 0.008 + 0.1, 5), h: expect.closeTo(0.012, 5) },
    ]);
  });

  it("prefers the place where the words are together over a stray copy of one of them", () => {
    // "ALBARÁN" is also a title higher up; the number is only next to the lower one.
    const found = findWords(sheet, "ALBARÁN 500.123");
    expect(found?.map((index) => sheet[index].y)).toEqual([0.8, 0.8]);
    // Label and value sit in different cells, so each gets its own box.
    expect(locateText(sheet, "ALBARÁN 500.123")).toHaveLength(2);
  });

  it("marks the right row of a table even when rows share most of their words", () => {
    expect(locateText(sheet, "2000000036 REF 77036 ML TUBO HELIPLAST Nº 36 GRIS 25,00 10,501 60 105,01")).toEqual([
      expect.objectContaining({ y: 0.32 }),
    ]);
    expect(locateText(sheet, "2000000016 REF 77016 ML TUBO HELIPLAST Nº 16 GRIS 50,00 4,192 60 83,84")).toEqual([
      expect.objectContaining({ y: 0.3 }),
    ]);
  });

  it("tolerates what OCR gets wrong: a wrong letter, glued words, lost accents and punctuation", () => {
    const noisy = page([{ y: 0.3, text: "SUMINISTR0S EJEMPL0,S.L. C1F B12345674" }]);
    expect(textOf(noisy, findWords(noisy, "SUMINISTROS EJEMPLO, S.L."))).toBe("SUMINISTR0S EJEMPL0,S.L.");
    expect(textOf(noisy, findWords(noisy, "CIF: B-12345674"))).toBe("B12345674");
  });

  it("returns nothing rather than a guess when the text is not really there", () => {
    expect(locateText(sheet, "OBRA 23/002-00")).toBeNull();
    // One common word out of several is not enough.
    expect(locateText(sheet, "ALBARÁN DE ENTREGA NÚMERO 998877")).toBeNull();
    // Short words must match exactly: "60" is not "66".
    expect(locateText(page([{ y: 0.1, text: "66" }]), "60")).toBeNull();
    expect(locateText(sheet, "")).toBeNull();
    expect(locateText(sheet, null)).toBeNull();
    expect(locateText([], "ALBARÁN 500.123")).toBeNull();
  });

  it("does not gather words from far apart on the page", () => {
    const scattered = page([
      { y: 0.1, text: "TOTAL" },
      { y: 0.9, text: "387,71" },
    ]);
    // Either word alone is under the share of the text that has to be found.
    expect(locateText(scattered, "TOTAL: EUR 387,71")).toBeNull();
  });

  it("draws one box per stretch of words on a line", () => {
    const boxes = boxesAround(
      page([
        { y: 0.1, text: "UNO DOS TRES" },
        { y: 0.2, text: "CUATRO" },
      ]),
    );
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toMatchObject({ x: 0.1, y: 0.1 });
    expect(boxes[0].w).toBeCloseTo(0.03 + 0.008 + 0.03 + 0.008 + 0.04, 5);
    expect(boxes[1]).toMatchObject({ x: 0.1, y: 0.2 });
  });
});

describe("where the fields of a document are", () => {
  const words = page([
    { y: 0.05, text: "SUMINISTROS EJEMPLO, S.L." },
    { y: 0.5, text: "1000000001 CINTA AISLANTE 20M X 19MM 3,00 4,300 55 5,81" },
  ]);
  const reviewed = toReviewed(albaran({ obra: field("23/002-00", "23/002-00"), lines: [line()] }));

  it("places each field on the page the extractor read it from, keyed the way the form names it", () => {
    const sources = locateSources(reviewed, [
      { number: 1, words },
      { number: 2, words: page([{ y: 0.3, text: "SUMINISTROS EJEMPLO, S.L." }]) },
    ]);
    expect(sources.supplierName).toEqual([expect.objectContaining({ page: 1, y: 0.05 })]);
    expect(sources["lines[o0]"]).toEqual([expect.objectContaining({ page: 1, y: 0.5 })]);
    // Handwritten on the real page, so not among the words: no mark, no guess.
    expect(sources.obra).toBeUndefined();
    expect(sources.deliveryDate).toBeUndefined();
  });

  it("looks on every page when the extractor gave no page", () => {
    const unplaced = toReviewed(albaran({ supplierName: { value: "SUMINISTROS EJEMPLO, S.L.", evidence: "SUMINISTROS EJEMPLO, S.L.", page: null, confidence: 0.9 } }));
    const sources = locateSources(unplaced, [
      { number: 3, words: page([{ y: 0.1, text: "OTRA COSA" }]) },
      { number: 4, words },
    ]);
    expect(sources.supplierName?.[0].page).toBe(4);
    expect(locateSources(unplaced, [])).toEqual({});
  });

  it("reads stored words and ignores anything that is not in the expected shape", () => {
    expect(parsePageWords([{ text: "A", x: 0.1, y: 0.2, w: 0.3, h: 0.1 }])).toHaveLength(1);
    expect(parsePageWords(null)).toBeNull();
    expect(parsePageWords([])).toBeNull();
    expect(parsePageWords([{ text: "A", x: 2, y: 0, w: 0, h: 0 }])).toBeNull();
    expect(parsePageWords("words")).toBeNull();
  });
});

describe("reading words with the local OCR engine", () => {
  it("keeps confident words with positions as fractions of the page", () => {
    const word = (text: string, confidence: number, bbox: { x0: number; y0: number; x1: number; y1: number }) => ({ text, confidence, bbox });
    const blocks = [
      {
        paragraphs: [
          {
            lines: [
              {
                words: [
                  word("ALBARÁN", 91, { x0: 100, y0: 200, x1: 300, y1: 240 }),
                  word("|", 80, { x0: 310, y0: 200, x1: 312, y1: 240 }),
                  word("smudge", 12, { x0: 400, y0: 200, x1: 500, y1: 240 }),
                  word("flat", 90, { x0: 600, y0: 200, x1: 600, y1: 240 }),
                ],
              },
            ],
          },
        ],
      },
    ] as unknown as Parameters<typeof wordsFromBlocks>[0];
    expect(wordsFromBlocks(blocks, 1000, 2000)).toEqual([{ text: "ALBARÁN", x: 0.1, y: 0.1, w: 0.2, h: 0.02 }]);
    expect(wordsFromBlocks(null, 1000, 2000)).toEqual([]);
  });

  it("reads a printed page without any network access and finds a field on it", async () => {
    const width = 1200;
    const height = 600;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect width="${width}" height="${height}" fill="#ffffff"/>
      <text x="80" y="150" font-family="Helvetica, Arial, sans-serif" font-size="44" fill="#000000">SUMINISTROS EJEMPLO</text>
      <text x="80" y="330" font-family="Helvetica, Arial, sans-serif" font-size="44" fill="#000000">ALBARAN 500123</text>
    </svg>`;
    const data = await sharp(Buffer.from(svg)).png().toBuffer();

    const [words] = await new TesseractWordReader().readPages([{ pageNumber: 1, mediaType: "image/png", data, widthPx: width, heightPx: height, dpi: 150 }]);
    expect(words.map((word) => normalizeToken(word.text))).toEqual(expect.arrayContaining(["SUMINISTROS", "EJEMPLO", "ALBARAN", "500123"]));

    const boxes = locateText(words, "ALBARÁN 500.123");
    expect(boxes).toHaveLength(1);
    // Around the second line of text, in fractions of the page.
    expect(boxes![0].x).toBeCloseTo(80 / width, 1);
    expect(boxes![0].y + boxes![0].h / 2).toBeCloseTo(315 / height, 1);
    expect(await new TesseractWordReader().readPages([])).toEqual([]);
  }, 30_000);
});
