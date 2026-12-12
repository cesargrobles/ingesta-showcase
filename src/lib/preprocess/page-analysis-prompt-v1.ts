/**
 * Prompts for stage 0 page analysis, version 1. Versioned like the extraction
 * prompts: new wording goes in a new file.
 */
const retry = (previousAnswer: string, problems: readonly string[]): string =>
  `Your previous answer did not match the schema. Correct only what is listed and keep everything else as it was.

Problems:
${problems.map((problem) => `- ${problem}`).join("\n")}

Previous answer:
${previousAnswer}`;

const ORIENTATION_GUIDE = `textTopEdge is the edge of the image, as given, where the top of the main printed text is:
- "top": the text reads normally.
- "bottom": the page is upside down.
- "right": the page lies on its side and the top of the text points to the right edge of the image.
- "left": the page lies on its side and the top of the text points to the left edge of the image.
- "unknown": the page has no text to judge.

Judge by the main printed text (letterhead, table headers), not by stamps, signatures or handwritten notes, which may be at any angle.`;

export const PAGE_ANALYSIS_PROMPT_V1 = {
  version: "page-analysis-v1",

  system(): string {
    return `You inspect scanned pages before data is extracted from them. The pages belong to ONE file received by Acme (Aplicaciones de Catenaria y Montajes Eléctricos, S.A.), a Spanish railway electrification contractor. Most files are delivery notes (albaranes) from suppliers. You receive the page images in order, each preceded by its page number. Do not extract data; only describe the pages.

Answer with the JSON object defined by the schema and nothing else. Include every page exactly once.

## Orientation (per page)

Scans are often rotated by 90° or 180°. ${ORIENTATION_GUIDE}

## Legibility (per page)

For each piece of key content say how well it can be read on that page:

- issuer: who issued the document (letterhead, company name, tax id).
- documentNumber: the number of the albarán or document.
- date: the date of the document.
- lines: what was delivered or done, with its quantities (or, on a transport document, the goods and weight).

Levels:
- "clear": you can read it with certainty.
- "doubtful": you can read it, but some characters could be something else (faint print, hurried handwriting).
- "unreadable": it is there, but you cannot read it reliably: lost or very faint print, washed-out handwriting, heavy blur, or cut off. If you would have to guess a number, it is unreadable.
- "absent": the page does not carry it (for example a continuation page without a header, or a back side with conditions).

Actually try to read each piece before answering; do not judge by the general look of the page. Rotation alone does not make anything less legible. When anything is doubtful or unreadable, say in legibilityReason (Spanish) what and why; otherwise leave it empty.

blank is true only for a page with no content at all (an empty back side). Give it "absent" for all key content and the documentIndex of the page before it.

## Documents (grouping and type)

A file may contain several documents merged into one PDF. Give each page the documentIndex of the document it belongs to, numbering documents from 1 in order of appearance.

- Same document: continuation pages ("Pág. 2/2"), the back side with conditions, and copies of the same albarán ("copia cliente", "copia transportista", a photo of the same albarán).
- Different documents: a different albarán number, a different supplier, or a different delivery or service.

For each document give:

- docType: "albaran" (delivery notes, work reports for services, transport documents such as a carta de porte), "factura", "factura_rectificativa", "pedido", "presupuesto", or "otro".
- albaranSubtype, only for albaranes ("none" otherwise):
  - A: material albarán printed by the supplier's ERP (table with code, description, quantity, often price).
  - B: handwritten albarán from a receipt book (talonario) with free-text descriptions of material.
  - S: services contracted BY ACME: machine or truck rental with or without operator, cranes, transport that Acme hires. Hours, days, trips or portes, usually handwritten.
  - C: transport paid by the supplier: a carta de porte or transport contract where the supplier or another company hires the carrier and Acme is only the consignee or delivery place.
  S versus C depends on who hires the transport: Acme as contracting party or the carrier's client means S; Acme only as consignee or destination means C.
- confidence in the type and subtype, and a one-sentence reason in Spanish.`;
  },

  user(pageCount: number): string {
    return `The ${pageCount === 1 ? "page" : `${pageCount} pages`} of the file follow${pageCount === 1 ? "s" : ""}. Describe ${pageCount === 1 ? "it" : "them"}.`;
  },

  retry,

  /** Second look at pages that were turned a quarter: are they upright now, or upside down? */
  orientationSystem(): string {
    return `You check the orientation of scanned document pages. You receive page images, each preceded by its page number. For each page answer where the top of its text is.

${ORIENTATION_GUIDE}

Answer with the JSON object defined by the schema and nothing else. Include every page exactly once.`;
  },

  orientationUser(pageCount: number): string {
    return `Check the orientation of ${pageCount === 1 ? "this page" : `these ${pageCount} pages`}.`;
  },
} as const;
