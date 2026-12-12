/**
 * What stage 0 asks a model about the pages of a file before extraction:
 * orientation, legibility, where one document ends and the next begins, and
 * what each document is. Version 1.
 *
 * The schemas have no nullable fields on purpose ("none", "unknown", "absent"
 * and empty strings stand for absence), so providers that limit union types
 * can still enforce them natively.
 */
import { z } from "zod";
import { ALBARAN_SUBTYPES, DOC_TYPES } from "@/lib/domain/document";

export const PAGE_ANALYSIS_SCHEMA_VERSION = "page-analysis-v1";

/** Edge of the image, as given, where the top of the text is. */
export const TEXT_TOP_EDGES = ["top", "right", "bottom", "left", "unknown"] as const;
export type TextTopEdge = (typeof TEXT_TOP_EDGES)[number];

/** How well one piece of key content can be read on a page. */
export const READING_LEVELS = ["clear", "doubtful", "unreadable", "absent"] as const;
export type ReadingLevel = (typeof READING_LEVELS)[number];

const readingLevel = z.enum(READING_LEVELS);

export const pageAnalysisSchema = z.object({
  pages: z.array(
    z.object({
      pageNumber: z.number().int().min(1),
      textTopEdge: z
        .enum(TEXT_TOP_EDGES)
        .describe("Edge of the image as given where the top of the main text is. 'top' when it reads normally"),
      blank: z.boolean().describe("True when the page has no content at all"),
      keyContent: z
        .object({
          issuer: readingLevel.describe("Who issued the document (letterhead, name, tax id)"),
          documentNumber: readingLevel.describe("The number of the albarán or document"),
          date: readingLevel,
          lines: readingLevel.describe("The lines: what was delivered or done, with quantities"),
        })
        .describe("How well each piece can be read on this page; 'absent' when the page does not carry it"),
      legibilityReason: z.string().describe("In Spanish, what cannot be read and why. Empty when everything is clear"),
      documentIndex: z.number().int().min(1).describe("Which document of the file this page belongs to, starting at 1"),
    }),
  ),
  documents: z.array(
    z.object({
      documentIndex: z.number().int().min(1),
      docType: z.enum(DOC_TYPES),
      albaranSubtype: z.enum([...ALBARAN_SUBTYPES, "none"]).describe("Only for albaranes; 'none' otherwise or if unclear"),
      confidence: z.number().min(0).max(1).describe("How sure you are of the type and subtype"),
      reason: z.string().describe("One short sentence in Spanish. For S or C, who hires the transport"),
    }),
  ),
});
export type PageAnalysis = z.infer<typeof pageAnalysisSchema>;
export type AnalyzedPage = PageAnalysis["pages"][number];

/** Answer of the orientation check that follows a quarter turn. */
export const orientationCheckSchema = z.object({
  pages: z.array(z.object({ pageNumber: z.number().int().min(1), textTopEdge: z.enum(TEXT_TOP_EDGES) })),
});
export type OrientationCheck = z.infer<typeof orientationCheckSchema>;

export type RotationDegrees = 0 | 90 | 180 | 270;

/**
 * Clockwise turn that would make a page upright, going by where the top of
 * its text is. Null when the model could not tell.
 *
 * Models tell upright from upside down reliably, but often confuse the two
 * sideways directions. So a quarter turn taken from here is only a first
 * guess: the caller must check the turned page again and flip it if it came
 * out upside down (see preprocess.ts).
 */
export function rotationForEdge(edge: TextTopEdge): RotationDegrees | null {
  switch (edge) {
    case "top":
      return 0;
    case "left":
      return 90;
    case "bottom":
      return 180;
    case "right":
      return 270;
    case "unknown":
      return null;
  }
}

const LEVEL_SCORE: Record<Exclude<ReadingLevel, "absent">, number> = { clear: 1, doubtful: 0.5, unreadable: 0 };

/**
 * Legibility of a page from 0 to 1: the mean over the key content the page
 * carries (clear 1, doubtful 0.5, unreadable 0). A page that carries none of
 * it, such as a back side with conditions, has nothing that could be misread
 * and scores 1.
 */
export function legibilityScore(keyContent: AnalyzedPage["keyContent"]): number {
  const present = Object.values(keyContent).filter((level): level is Exclude<ReadingLevel, "absent"> => level !== "absent");
  if (present.length === 0) return 1;
  const total = present.reduce((sum, level) => sum + LEVEL_SCORE[level], 0);
  return Math.round((total / present.length) * 100) / 100;
}
