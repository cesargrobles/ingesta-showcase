import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/config/settings";
import { countUnionParameters } from "@/lib/extraction/llm/anthropic";
import { zodToJsonSchema } from "@/lib/extraction/json-schema";
import type { PageImage } from "@/lib/extraction/types";
import type { AnalysisMeta, PageAnalyzer } from "@/lib/preprocess/analyzer";
import { inkMetrics, isBlank, rotatePage, sha256Hex } from "@/lib/preprocess/image-ops";
import {
  legibilityScore,
  pageAnalysisSchema,
  rotationForEdge,
  type AnalyzedPage,
  type PageAnalysis,
  type TextTopEdge,
} from "@/lib/preprocess/page-analysis";
import { preprocessDocument } from "@/lib/preprocess/preprocess";
import { renderDocument } from "@/lib/preprocess/render";

const SETTINGS = { preprocess: { ...DEFAULT_SETTINGS.preprocess, renderDpi: 150 } };

const META: AnalysisMeta = {
  analyzerProfile: "fake",
  provider: null,
  model: "fake-model",
  promptVersion: "page-analysis-v1",
  schemaVersion: "page-analysis-v1",
  dataResidency: "local",
  tokensIn: 100,
  tokensOut: 20,
  estimatedCost: "0.001000",
  costCurrency: "USD",
  latencyMs: 5,
  calls: 1,
};

/** A page with a dark bar along its top edge and some text, 200 × 280 px. */
async function pagePng(label: string): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="280">
    <rect width="200" height="280" fill="#ffffff"/>
    <rect x="0" y="0" width="200" height="30" fill="#000000"/>
    <text x="12" y="90" font-family="Helvetica" font-size="18" fill="#111111">${label}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const blankPng = () => sharp({ create: { width: 200, height: 280, channels: 3, background: "#ffffff" } }).png().toBuffer();

async function pdfOf(pages: Buffer[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (const png of pages) {
    const image = await pdf.embedPng(png);
    pdf.addPage([200, 280]).drawImage(image, { x: 0, y: 0, width: 200, height: 280 });
  }
  return pdf.save();
}

const CLEAR = { issuer: "clear", documentNumber: "clear", date: "clear", lines: "clear" } as const;

function analyzedPage(pageNumber: number, overrides: Partial<AnalyzedPage> = {}): AnalyzedPage {
  return { pageNumber, textTopEdge: "top", blank: false, keyContent: CLEAR, legibilityReason: "", documentIndex: 1, ...overrides };
}

/** Replays a canned analysis and records which pages it was shown. */
class FakeAnalyzer implements PageAnalyzer {
  readonly profileId = "fake";
  readonly analyzed: number[][] = [];
  readonly checked: number[][] = [];

  constructor(
    private readonly pages: Record<number, Partial<AnalyzedPage>> = {},
    private readonly documents: PageAnalysis["documents"] = [
      { documentIndex: 1, docType: "albaran", albaranSubtype: "A", confidence: 0.9, reason: "Albarán impreso" },
    ],
    private readonly afterTurn: Record<number, TextTopEdge> = {},
  ) {}

  async analyze(pages: PageImage[]) {
    this.analyzed.push(pages.map((page) => page.pageNumber));
    return {
      analysis: {
        pages: pages.map((page) => analyzedPage(page.pageNumber, this.pages[page.pageNumber])),
        documents: this.documents,
      },
      meta: META,
    };
  }

  async checkOrientation(pages: PageImage[]) {
    this.checked.push(pages.map((page) => page.pageNumber));
    return {
      check: { pages: pages.map((page) => ({ pageNumber: page.pageNumber, textTopEdge: this.afterTurn[page.pageNumber] ?? "top" })) },
      meta: META,
    };
  }
}

/** The edge with the darkest strip; the dark bar marks the top of the page. */
async function darkEdge(image: PageImage): Promise<"top" | "right" | "bottom" | "left"> {
  // Raw pixels of the crop: sharp's stats() would measure the whole input image instead.
  const strip = async (region: { left: number; top: number; width: number; height: number }) => {
    const pixels = await sharp(image.data).extract(region).greyscale().raw().toBuffer();
    return pixels.reduce((sum, value) => sum + value, 0) / pixels.length;
  };
  const { widthPx: width, heightPx: height } = image;
  const band = Math.round(Math.min(width, height) * 0.08);
  const means = {
    top: await strip({ left: 0, top: 0, width, height: band }),
    bottom: await strip({ left: 0, top: height - band, width, height: band }),
    left: await strip({ left: 0, top: 0, width: band, height }),
    right: await strip({ left: width - band, top: 0, width: band, height }),
  };
  return Object.entries(means).sort((a, b) => a[1] - b[1])[0][0] as "top" | "right" | "bottom" | "left";
}

describe("page analysis helpers", () => {
  it("maps the text's top edge to the turn that fixes it", () => {
    expect(rotationForEdge("top")).toBe(0);
    expect(rotationForEdge("left")).toBe(90);
    expect(rotationForEdge("bottom")).toBe(180);
    expect(rotationForEdge("right")).toBe(270);
    expect(rotationForEdge("unknown")).toBeNull();
  });

  it("scores legibility from the key content a page carries", () => {
    expect(legibilityScore(CLEAR)).toBe(1);
    expect(legibilityScore({ issuer: "clear", documentNumber: "unreadable", date: "unreadable", lines: "doubtful" })).toBe(0.38);
    expect(legibilityScore({ issuer: "absent", documentNumber: "absent", date: "absent", lines: "doubtful" })).toBe(0.5);
    // A back side with conditions carries nothing that could be misread.
    expect(legibilityScore({ issuer: "absent", documentNumber: "absent", date: "absent", lines: "absent" })).toBe(1);
  });

  it("keeps the analysis schema free of union types, so providers can enforce it", () => {
    expect(countUnionParameters(zodToJsonSchema(pageAnalysisSchema))).toBe(0);
  });
});

describe("image operations", () => {
  it("tells blank pages from pages with content", async () => {
    const [content] = (await renderDocument(await pagePng("ALBARAN 1"), { dpi: 150 })).pages;
    const [blank] = (await renderDocument(await blankPng(), { dpi: 150 })).pages;
    expect(isBlank(await inkMetrics(content))).toBe(false);
    expect(isBlank(await inkMetrics(blank))).toBe(true);
  });

  it("rotates clockwise and hashes files", async () => {
    const [page] = (await renderDocument(await pagePng("ALBARAN 1"), { dpi: 150 })).pages;
    const turned = await rotatePage(page, 90);
    expect([turned.widthPx, turned.heightPx]).toEqual([page.heightPx, page.widthPx]);
    expect(await darkEdge(turned)).toBe("right");
    expect(await rotatePage(page, 0)).toBe(page);
    expect(sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("decodes HEIC photos", async () => {
    const heic = await readFile(path.join(__dirname, "../fixtures/photo.heic"));
    const rendered = await renderDocument(heic, { dpi: 200 });
    expect(rendered.fileType).toBe("heic");
    expect(rendered.pages).toHaveLength(1);
    expect(rendered.pages[0]).toMatchObject({ widthPx: 320, heightPx: 240, mediaType: "image/png" });
  });
});

describe("preprocessDocument", () => {
  it("passes a clean upright page through as one legible document", async () => {
    const analyzer = new FakeAnalyzer();
    const bytes = await pagePng("ALBARAN 1");
    const result = await preprocessDocument(bytes, { settings: SETTINGS, analyzer });

    expect(result.fileHash).toBe(sha256Hex(bytes));
    expect(result.pageCount).toBe(1);
    expect(result.parts).toHaveLength(1);
    expect(result.parts[0]).toMatchObject({
      index: 1,
      pageStart: 1,
      pageEnd: 1,
      docType: "albaran",
      albaranSubtype: "A",
      classificationConfidence: 0.9,
      illegible: null,
    });
    expect(result.parts[0].pages[0]).toMatchObject({ rotationApplied: 0, rotationUncertain: false, blank: false, legibility: 1 });
    expect(analyzer.checked).toEqual([]);
    expect(result.analysis?.calls).toBe(1);
  });

  it("turns upside-down pages without a second look", async () => {
    const upsideDown = await sharp(await pagePng("ALBARAN 1")).rotate(180).png().toBuffer();
    const analyzer = new FakeAnalyzer({ 1: { textTopEdge: "bottom" } });
    const result = await preprocessDocument(upsideDown, { settings: SETTINGS, analyzer });

    const [page] = result.parts[0].pages;
    expect(page.rotationApplied).toBe(180);
    expect(await darkEdge(page.image)).toBe("top");
    expect(analyzer.checked).toEqual([]);
  });

  it("flips a sideways page when the first guess leaves it upside down", async () => {
    // The top of the text is at the LEFT edge, but the analyzer says "right" (a common model mistake).
    const sideways = await sharp(await pagePng("ALBARAN 1")).rotate(270).png().toBuffer();
    const analyzer = new FakeAnalyzer({ 1: { textTopEdge: "right" } }, undefined, { 1: "bottom" });
    const result = await preprocessDocument(sideways, { settings: SETTINGS, analyzer });

    const [page] = result.parts[0].pages;
    expect(page.rotationApplied).toBe(90);
    expect(page.rotationUncertain).toBe(false);
    expect(await darkEdge(page.image)).toBe("top");
    expect(analyzer.checked).toEqual([[1]]);
    expect(result.analysis?.calls).toBe(2);
  });

  it("leaves a page as it came when the orientation stays unclear", async () => {
    const sideways = await sharp(await pagePng("ALBARAN 1")).rotate(90).png().toBuffer();
    const analyzer = new FakeAnalyzer({ 1: { textTopEdge: "right" } }, undefined, { 1: "left" });
    const result = await preprocessDocument(sideways, { settings: SETTINGS, analyzer });
    expect(result.parts[0].pages[0]).toMatchObject({ rotationApplied: 0, rotationUncertain: true });

    const unknown = await preprocessDocument(sideways, { settings: SETTINGS, analyzer: new FakeAnalyzer({ 1: { textTopEdge: "unknown" } }) });
    expect(unknown.parts[0].pages[0]).toMatchObject({ rotationApplied: 0, rotationUncertain: true });

    const off = { preprocess: { ...SETTINGS.preprocess, fixRotation: false } };
    const untouched = await preprocessDocument(sideways, { settings: off, analyzer: new FakeAnalyzer({ 1: { textTopEdge: "right" } }) });
    expect(untouched.parts[0].pages[0]).toMatchObject({ rotationApplied: 0, rotationUncertain: false });
  });

  it("splits a merged PDF into documents and keeps blank pages with the one before", async () => {
    const pdf = await pdfOf([await pagePng("ALBARAN 1"), await pagePng("ALBARAN 1 PAG 2"), await blankPng(), await pagePng("PARTE 7")]);
    const analyzer = new FakeAnalyzer({ 4: { documentIndex: 2 } }, [
      { documentIndex: 1, docType: "albaran", albaranSubtype: "A", confidence: 0.9, reason: "Albarán impreso" },
      { documentIndex: 2, docType: "albaran", albaranSubtype: "S", confidence: 0.8, reason: "Parte de trabajo contratado por Acme" },
    ]);
    const result = await preprocessDocument(pdf, { settings: SETTINGS, analyzer });

    // The blank page is found locally and never sent to the analyzer.
    expect(analyzer.analyzed).toEqual([[1, 2, 4]]);
    expect(result.parts.map((part) => [part.pageStart, part.pageEnd, part.albaranSubtype])).toEqual([
      [1, 3, "A"],
      [4, 4, "S"],
    ]);
    expect(result.parts[0].pages[2]).toMatchObject({ pageNumber: 3, blank: true, legibility: null });
    expect(result.parts.every((part) => part.illegible === null)).toBe(true);

    const noSplit = { preprocess: { ...SETTINGS.preprocess, splitMultipleDocuments: false } };
    const whole = await preprocessDocument(pdf, { settings: noSplit, analyzer: new FakeAnalyzer({ 4: { documentIndex: 2 } }) });
    expect(whole.parts.map((part) => [part.pageStart, part.pageEnd])).toEqual([[1, 4]]);
  });

  it("gates documents with an unreadable page and explains why", async () => {
    const pdf = await pdfOf([await pagePng("ALBARAN 1"), await pagePng("ALBARAN 2")]);
    const reason = "El número y la fecha están muy tenues.";
    const analyzer = new FakeAnalyzer({
      2: {
        documentIndex: 2,
        keyContent: { issuer: "clear", documentNumber: "unreadable", date: "unreadable", lines: "doubtful" },
        legibilityReason: reason,
      },
    });
    const result = await preprocessDocument(pdf, { settings: SETTINGS, analyzer });

    expect(result.parts[0].illegible).toBeNull();
    expect(result.parts[1].illegible).toEqual({ code: "low_legibility", pages: [2], detail: reason });
    expect(result.parts[1].pages[0].legibility).toBe(0.38);

    // The threshold comes from settings.
    const lenient = { preprocess: { ...SETTINGS.preprocess, legibilityThreshold: 0.3 } };
    const passed = await preprocessDocument(pdf, { settings: lenient, analyzer });
    expect(passed.parts[1].illegible).toBeNull();
  });

  it("gates a blank file without calling the analyzer", async () => {
    const analyzer = new FakeAnalyzer();
    const result = await preprocessDocument(await pdfOf([await blankPng(), await blankPng()]), { settings: SETTINGS, analyzer });
    expect(analyzer.analyzed).toEqual([]);
    expect(result.analysis).toBeNull();
    expect(result.parts).toHaveLength(1);
    expect(result.parts[0].illegible).toEqual({ code: "blank", pages: [1, 2], detail: null });
  });

  it("works without an analyzer: one document, unrotated, legibility unknown", async () => {
    const result = await preprocessDocument(await pdfOf([await pagePng("A"), await pagePng("B")]), { settings: SETTINGS, analyzer: null });
    expect(result.analysis).toBeNull();
    expect(result.parts).toHaveLength(1);
    expect(result.parts[0]).toMatchObject({ pageStart: 1, pageEnd: 2, docType: null, albaranSubtype: null, illegible: null });
    expect(result.parts[0].pages.map((page) => page.legibility)).toEqual([null, null]);
  });
});
