/**
 * Stage 0, Preproceso: everything that happens to an uploaded file before
 * extraction.
 *
 *   1. hash the file (exact duplicates are detected by this hash)
 *   2. render it to page images
 *   3. spot blank pages locally, without a model
 *   4. ask the page analyzer for orientation, legibility, document boundaries
 *      and document type
 *   5. turn sideways and upside-down pages upright
 *   6. split the file into documents when it holds several
 *   7. legibility gate: a document with an unreadable page is not extracted
 *
 * The result is a plan; storing pages and creating documents is the pipeline's
 * job. Without an analyzer (no model may be used) the file becomes one
 * document, unrotated, with unknown legibility, and only blank files are gated.
 */
import type { AppSettings } from "@/lib/config/settings";
import type { AlbaranSubtype, DocType } from "@/lib/domain/document";
import type { PageImage } from "@/lib/extraction/types";
import { silentLogger, type Logger } from "@/lib/log";
import { addAnalysisMeta, type AnalysisMeta, type PageAnalyzer } from "./analyzer";
import type { FileType } from "./file-type";
import { inkMetrics, isBlank, rotatePage, sha256Hex } from "./image-ops";
import { legibilityScore, rotationForEdge, type AnalyzedPage, type PageAnalysis, type RotationDegrees } from "./page-analysis";
import { renderDocument } from "./render";

export interface PreprocessedPage {
  /** 1-based position in the original file. */
  pageNumber: number;
  /** Full-resolution image, already turned upright. */
  image: PageImage;
  /** Clockwise degrees applied to the rendered page. */
  rotationApplied: RotationDegrees;
  /** The orientation could not be established, so the page was left as it came. */
  rotationUncertain: boolean;
  blank: boolean;
  /** 0–1, or null when no analyzer looked at the page. */
  legibility: number | null;
  /** In Spanish, from the analyzer. */
  legibilityReason: string | null;
}

export type IllegibleCode = "blank" | "low_legibility";

export interface DocumentPart {
  /** 1-based position of the document inside the file. */
  index: number;
  pageStart: number;
  pageEnd: number;
  pages: PreprocessedPage[];
  docType: DocType | null;
  albaranSubtype: AlbaranSubtype | null;
  /** Confidence of type and subtype, 0–1. */
  classificationConfidence: number | null;
  /** In Spanish, from the analyzer. */
  classificationReason: string | null;
  /** Set when the document must not be extracted. */
  illegible: { code: IllegibleCode; pages: number[]; detail: string | null } | null;
}

export interface PreprocessResult {
  fileType: FileType;
  /** SHA-256 of the file. */
  fileHash: string;
  pageCount: number;
  parts: DocumentPart[];
  /** Usage of the analyzer calls; null when no analyzer ran. */
  analysis: AnalysisMeta | null;
}

export interface PreprocessOptions {
  settings: Pick<AppSettings, "preprocess">;
  analyzer: PageAnalyzer | null;
  signal?: AbortSignal;
  logger?: Logger;
}

/** The second look after a quarter turn only needs to tell upright from upside down. */
const ORIENTATION_CHECK_LONG_EDGE_PX = 1024;

interface PageState {
  rendered: PageImage;
  blank: boolean;
  analyzed: AnalyzedPage | null;
  rotation: RotationDegrees;
  rotationUncertain: boolean;
}

export async function preprocessDocument(bytes: Uint8Array, options: PreprocessOptions): Promise<PreprocessResult> {
  const { settings, analyzer } = options;
  const log = options.logger ?? silentLogger;
  const fileHash = sha256Hex(bytes);
  const rendered = await renderDocument(bytes, { dpi: settings.preprocess.renderDpi });

  const states: PageState[] = await Promise.all(
    rendered.pages.map(async (page) => ({
      rendered: page,
      blank: isBlank(await inkMetrics(page)),
      analyzed: null,
      rotation: 0 as RotationDegrees,
      rotationUncertain: false,
    })),
  );

  let analysis: PageAnalysis | null = null;
  let meta: AnalysisMeta | null = null;
  const toAnalyze = states.filter((state) => !state.blank);
  if (analyzer && toAnalyze.length > 0) {
    const analyzeOptions = { longEdgePx: settings.preprocess.analysisLongEdgePx, signal: options.signal, logger: options.logger };
    const first = await analyzer.analyze(
      toAnalyze.map((state) => state.rendered),
      analyzeOptions,
    );
    analysis = first.analysis;
    meta = first.meta;
    for (const state of states) {
      state.analyzed = analysis.pages.find((page) => page.pageNumber === state.rendered.pageNumber) ?? null;
      if (state.analyzed?.blank) state.blank = true;
    }

    if (settings.preprocess.fixRotation) {
      const check = await fixRotation(states, analyzer, { ...analyzeOptions, longEdgePx: ORIENTATION_CHECK_LONG_EDGE_PX });
      if (check) meta = addAnalysisMeta(meta, check);
    }
  }

  const pages: PreprocessedPage[] = await Promise.all(
    states.map(async (state) => ({
      pageNumber: state.rendered.pageNumber,
      image: await rotatePage(state.rendered, state.rotation),
      rotationApplied: state.rotation,
      rotationUncertain: state.rotationUncertain,
      blank: state.blank,
      legibility: state.analyzed && !state.blank ? legibilityScore(state.analyzed.keyContent) : null,
      legibilityReason: state.analyzed?.legibilityReason.trim() || null,
    })),
  );

  const groups = settings.preprocess.splitMultipleDocuments ? groupPages(states) : [states.map((_, index) => index)];
  const parts = groups.map((indexes, position) =>
    buildPart(position + 1, indexes.map((index) => pages[index]), states[indexes[0]], analysis, settings.preprocess.legibilityThreshold),
  );

  log.info("preprocess.done", {
    pages: pages.length,
    parts: parts.length,
    rotated: pages.filter((page) => page.rotationApplied !== 0).length,
    rotationUncertain: pages.filter((page) => page.rotationUncertain).length,
    blank: pages.filter((page) => page.blank).length,
    illegibleParts: parts.filter((part) => part.illegible).length,
    analyzed: analysis !== null,
  });

  return { fileType: rendered.fileType, fileHash, pageCount: pages.length, parts, analysis: meta };
}

/**
 * Decides each page's rotation. Upside-down pages are turned directly. For
 * sideways pages the analyzer's direction is only a first guess (models mix
 * up left and right), so the turned page is shown again: if it came out upside
 * down it is flipped, and if it still is not upright it is left as it came.
 */
async function fixRotation(
  states: PageState[],
  analyzer: PageAnalyzer,
  options: { longEdgePx: number; signal?: AbortSignal; logger?: Logger },
): Promise<AnalysisMeta | null> {
  const quarterTurns: PageState[] = [];
  for (const state of states) {
    if (!state.analyzed || state.blank) continue;
    const guess = rotationForEdge(state.analyzed.textTopEdge);
    if (guess === null) {
      state.rotationUncertain = true;
    } else if (guess === 180) {
      state.rotation = 180;
    } else if (guess !== 0) {
      state.rotation = guess;
      quarterTurns.push(state);
    }
  }
  if (quarterTurns.length === 0) return null;

  const turned = await Promise.all(quarterTurns.map((state) => rotatePage(state.rendered, state.rotation)));
  const { check, meta } = await analyzer.checkOrientation(turned, options);
  for (const state of quarterTurns) {
    const edge = check.pages.find((page) => page.pageNumber === state.rendered.pageNumber)?.textTopEdge;
    if (edge === "top") continue;
    if (edge === "bottom") {
      state.rotation = ((state.rotation + 180) % 360) as RotationDegrees;
    } else {
      state.rotation = 0;
      state.rotationUncertain = true;
    }
  }
  return meta;
}

/**
 * Page indexes grouped into documents: a new document starts whenever the
 * analyzer's document index changes between consecutive analyzed pages. Blank
 * and unanalyzed pages stay with the document before them.
 */
function groupPages(states: PageState[]): number[][] {
  const groups: number[][] = [];
  let current: number | null = null;
  states.forEach((state, index) => {
    const documentIndex = state.analyzed && !state.blank ? state.analyzed.documentIndex : null;
    const startsNew = groups.length === 0 || (documentIndex !== null && current !== null && documentIndex !== current);
    if (startsNew) groups.push([]);
    if (documentIndex !== null) current = documentIndex;
    groups[groups.length - 1].push(index);
  });
  return groups;
}

function buildPart(
  index: number,
  pages: PreprocessedPage[],
  firstState: PageState,
  analysis: PageAnalysis | null,
  legibilityThreshold: number,
): DocumentPart {
  const documentIndex = pages
    .map((page) => analysis?.pages.find((analyzed) => analyzed.pageNumber === page.pageNumber && !analyzed.blank)?.documentIndex)
    .find((value): value is number => value !== undefined);
  const described = analysis?.documents.find((document) => document.documentIndex === (documentIndex ?? firstState.analyzed?.documentIndex));

  const content = pages.filter((page) => !page.blank);
  const unreadable = content.filter((page) => page.legibility !== null && page.legibility < legibilityThreshold);
  let illegible: DocumentPart["illegible"] = null;
  if (content.length === 0) {
    illegible = { code: "blank", pages: pages.map((page) => page.pageNumber), detail: null };
  } else if (unreadable.length > 0) {
    illegible = {
      code: "low_legibility",
      pages: unreadable.map((page) => page.pageNumber),
      detail: unreadable.map((page) => page.legibilityReason).filter(Boolean).join(" ") || null,
    };
  }

  return {
    index,
    pageStart: pages[0].pageNumber,
    pageEnd: pages[pages.length - 1].pageNumber,
    pages,
    docType: described?.docType ?? null,
    albaranSubtype: described && described.albaranSubtype !== "none" && described.docType === "albaran" ? described.albaranSubtype : null,
    classificationConfidence: described?.confidence ?? null,
    classificationReason: described?.reason.trim() || null,
    illegible,
  };
}
