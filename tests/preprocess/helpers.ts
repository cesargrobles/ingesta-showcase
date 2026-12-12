/**
 * Shared helpers for preprocess and pipeline tests: synthetic pages and PDFs,
 * and an analyzer that replays a canned answer.
 */
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import type { PageImage } from "@/lib/extraction/types";
import type { AnalysisMeta, PageAnalyzer } from "@/lib/preprocess/analyzer";
import type { AnalyzedPage, PageAnalysis, TextTopEdge } from "@/lib/preprocess/page-analysis";

export const META: AnalysisMeta = {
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
export async function pagePng(label: string): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="280">
    <rect width="200" height="280" fill="#ffffff"/>
    <rect x="0" y="0" width="200" height="30" fill="#000000"/>
    <text x="12" y="90" font-family="Helvetica" font-size="18" fill="#111111">${label}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

export const blankPng = () => sharp({ create: { width: 200, height: 280, channels: 3, background: "#ffffff" } }).png().toBuffer();

export async function pdfOf(pages: Buffer[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (const png of pages) {
    const image = await pdf.embedPng(png);
    pdf.addPage([200, 280]).drawImage(image, { x: 0, y: 0, width: 200, height: 280 });
  }
  return pdf.save();
}

export const CLEAR = { issuer: "clear", documentNumber: "clear", date: "clear", lines: "clear" } as const;

export function analyzedPage(pageNumber: number, overrides: Partial<AnalyzedPage> = {}): AnalyzedPage {
  return { pageNumber, textTopEdge: "top", blank: false, keyContent: CLEAR, legibilityReason: "", documentIndex: 1, ...overrides };
}

/** Replays a canned analysis and records which pages it was shown. */
export class FakeAnalyzer implements PageAnalyzer {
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
