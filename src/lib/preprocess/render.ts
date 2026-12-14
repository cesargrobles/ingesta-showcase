/**
 * Turns an uploaded file into page images.
 *
 * Almost every real albarán is a scanned PDF without a usable text layer, so
 * the main path renders each page at the configured resolution (200–300 dpi)
 * and the extractor reads the images. PDFs are rendered with pdf.js on a
 * native canvas; its WebAssembly decoders handle the JBIG2 and JPEG 2000
 * images that scanner "compact PDF" modes produce. Images are decoded with
 * sharp, honouring EXIF orientation; multi-page TIFFs give one page each.
 * HEIC photos (phones) go through a WebAssembly decoder first, because the
 * image library ships without the HEVC codec.
 *
 * Runs in Node only (scripts and the worker), never in the browser.
 */
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import sharp from "sharp";
import type { PageImage } from "@/lib/extraction/types";
import { detectFileType, type FileType } from "./file-type";

export interface RenderOptions {
  dpi: number;
  /** Refuse files with more pages than this. */
  maxPages?: number;
}

export interface RenderedDocument {
  fileType: FileType;
  pages: PageImage[];
}

export type RenderErrorCode = "unknown_type" | "unsupported_type" | "too_many_pages" | "unreadable";

export class RenderError extends Error {
  constructor(
    readonly code: RenderErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "RenderError";
  }
}

const DEFAULT_MAX_PAGES = 50;
/** Guards against huge drawings: a page never renders above ~40 megapixels. */
const MAX_RENDER_PIXELS = 40_000_000;
const POINTS_PER_INCH = 72;

export async function renderDocument(bytes: Uint8Array, options: RenderOptions): Promise<RenderedDocument> {
  const fileType = detectFileType(bytes);
  if (!fileType) throw new RenderError("unknown_type", "The file type could not be recognised from its content");
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;

  switch (fileType) {
    case "pdf":
      return { fileType, pages: await renderPdf(bytes, options.dpi, maxPages) };
    case "jpeg":
    case "png":
    case "webp":
    case "tiff":
      return { fileType, pages: await decodeImage(bytes, maxPages) };
    case "heic":
      return { fileType, pages: await decodeHeic(bytes, maxPages) };
  }
}

/**
 * Folder of pdf.js assets (WebAssembly decoders, fonts, character maps) on disk.
 * Resolved from the working directory at run time, through a require that
 * bundlers do not rewrite: inside a bundled server a static resolve returns a
 * module id, not a path.
 */
export function pdfjsAssetDir(sub: string): string {
  const { createRequire } = process.getBuiltinModule("node:module");
  const runtimeRequire = createRequire(path.join(process.cwd(), "package.json"));
  const root = path.dirname(runtimeRequire.resolve("pdfjs-dist/package.json"));
  // pdf.js reads these with fs in Node and appends file names. It only accepts a
  // folder that ends in a forward slash, so use forward slashes on Windows too
  // (its file system accepts both).
  return `${path.join(root, sub).split(path.sep).join("/")}/`;
}

async function renderPdf(bytes: Uint8Array, dpi: number, maxPages: number): Promise<PageImage[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    // pdf.js takes ownership of the buffer it is given, so pass a copy.
    data: new Uint8Array(bytes),
    wasmUrl: pdfjsAssetDir("wasm"),
    standardFontDataUrl: pdfjsAssetDir("standard_fonts"),
    cMapUrl: pdfjsAssetDir("cmaps"),
    disableFontFace: true,
    verbosity: 0,
  });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch (error) {
    await task.destroy();
    throw new RenderError("unreadable", "The PDF could not be opened", { cause: error });
  }

  try {
    if (doc.numPages > maxPages) {
      throw new RenderError("too_many_pages", `The PDF has ${doc.numPages} pages; the limit is ${maxPages}`);
    }
    const pages: PageImage[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      const natural = page.getViewport({ scale: 1 });
      let scale = dpi / POINTS_PER_INCH;
      if (natural.width * natural.height * scale * scale > MAX_RENDER_PIXELS) {
        scale = Math.sqrt(MAX_RENDER_PIXELS / (natural.width * natural.height));
      }
      const viewport = page.getViewport({ scale });
      const width = Math.ceil(viewport.width);
      const height = Math.ceil(viewport.height);

      const canvas = createCanvas(width, height);
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      await page.render({
        canvasContext: context as unknown as CanvasRenderingContext2D,
        canvas: canvas as unknown as HTMLCanvasElement,
        viewport,
      }).promise;

      pages.push({
        pageNumber,
        mediaType: "image/png",
        data: await canvas.encode("png"),
        widthPx: width,
        heightPx: height,
        dpi: Math.round(scale * POINTS_PER_INCH),
      });
      page.cleanup();
    }
    return pages;
  } catch (error) {
    if (error instanceof RenderError) throw error;
    throw new RenderError("unreadable", "A PDF page could not be rendered", { cause: error });
  } finally {
    await task.destroy();
  }
}

async function decodeImage(bytes: Uint8Array, maxPages: number): Promise<PageImage[]> {
  try {
    const metadata = await sharp(bytes).metadata();
    const pageCount = metadata.pages ?? 1;
    if (pageCount > maxPages) {
      throw new RenderError("too_many_pages", `The image has ${pageCount} pages; the limit is ${maxPages}`);
    }
    const pages: PageImage[] = [];
    for (let index = 0; index < pageCount; index += 1) {
      // rotate() with no angle applies the EXIF orientation.
      const { data, info } = await sharp(bytes, { page: index }).rotate().png().toBuffer({ resolveWithObject: true });
      pages.push({
        pageNumber: index + 1,
        mediaType: "image/png",
        data,
        widthPx: info.width,
        heightPx: info.height,
        dpi: metadata.density ?? null,
      });
    }
    return pages;
  } catch (error) {
    if (error instanceof RenderError) throw error;
    throw new RenderError("unreadable", "The image could not be decoded", { cause: error });
  }
}

/** Phone photos. Each image in the container becomes a page. */
async function decodeHeic(bytes: Uint8Array, maxPages: number): Promise<PageImage[]> {
  let frames: Uint8Array[];
  try {
    const { default: convert } = await import("heic-convert");
    const images = await convert.all({ buffer: bytes, format: "JPEG", quality: 0.95 });
    if (images.length > maxPages) {
      throw new RenderError("too_many_pages", `The image has ${images.length} pages; the limit is ${maxPages}`);
    }
    frames = [];
    for (const image of images) frames.push(await image.convert());
  } catch (error) {
    if (error instanceof RenderError) throw error;
    throw new RenderError("unreadable", "The HEIC image could not be decoded", { cause: error });
  }
  const pages: PageImage[] = [];
  for (const [index, frame] of frames.entries()) {
    const [page] = await decodeImage(frame, 1);
    pages.push({ ...page, pageNumber: index + 1 });
  }
  return pages;
}
