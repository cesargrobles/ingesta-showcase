import { existsSync, readdirSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { detectFileType } from "@/lib/preprocess/file-type";
import { fitImage } from "@/lib/preprocess/fit-image";
import { pdfjsAssetDir, renderDocument, RenderError } from "@/lib/preprocess/render";

/** A synthetic "scanned" PDF: each page is an A4 image, like a scanner produces. */
async function scannedPdf(pageCount: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const scan = await sharp({ create: { width: 827, height: 1169, channels: 3, background: "#f4f1ea" } })
    .jpeg()
    .toBuffer();
  const image = await pdf.embedJpg(scan);
  for (let index = 0; index < pageCount; index += 1) {
    const page = pdf.addPage([595.28, 841.89]); // A4 in points
    page.drawImage(image, { x: 0, y: 0, width: 595.28, height: 841.89 });
  }
  return pdf.save();
}

describe("detectFileType", () => {
  it("recognises files by content, not by name", async () => {
    expect(detectFileType(await scannedPdf(1))).toBe("pdf");
    expect(detectFileType(await sharp({ create: { width: 2, height: 2, channels: 3, background: "#fff" } }).png().toBuffer())).toBe("png");
    expect(detectFileType(await sharp({ create: { width: 2, height: 2, channels: 3, background: "#fff" } }).jpeg().toBuffer())).toBe("jpeg");
    expect(detectFileType(await sharp({ create: { width: 2, height: 2, channels: 3, background: "#fff" } }).tiff().toBuffer())).toBe("tiff");
    expect(detectFileType(new TextEncoder().encode("hello"))).toBeNull();
  });
});

describe("renderDocument", () => {
  it("renders every PDF page at the requested resolution", async () => {
    const rendered = await renderDocument(await scannedPdf(2), { dpi: 100 });
    expect(rendered.fileType).toBe("pdf");
    expect(rendered.pages).toHaveLength(2);
    const [first] = rendered.pages;
    // A4 at 100 dpi is about 827 × 1170 px.
    expect(first.widthPx).toBeGreaterThanOrEqual(826);
    expect(first.widthPx).toBeLessThanOrEqual(828);
    expect(first.heightPx).toBeGreaterThanOrEqual(1169);
    expect(first.heightPx).toBeLessThanOrEqual(1171);
    expect(first.dpi).toBe(100);
    expect(detectFileType(first.data)).toBe("png");
  });

  it("hands pdf.js its asset folders the way it accepts them on every operating system", () => {
    // pdf.js refuses a folder that does not end in "/" (so "\\" on Windows
    // stopped every PDF) and reads a file as folder + name.
    for (const sub of ["wasm", "standard_fonts", "cmaps"]) {
      const dir = pdfjsAssetDir(sub);
      expect(dir.endsWith("/")).toBe(true);
      expect(dir).not.toContain("\\");
      const [file] = readdirSync(dir);
      expect(existsSync(`${dir}${file}`)).toBe(true);
    }
  });

  it("refuses files over the page limit and files it cannot recognise", async () => {
    await expect(renderDocument(await scannedPdf(3), { dpi: 72, maxPages: 2 })).rejects.toMatchObject({ code: "too_many_pages" });
    await expect(renderDocument(new TextEncoder().encode("not a document"), { dpi: 72 })).rejects.toBeInstanceOf(RenderError);
  });

  it("decodes TIFF images into pages", async () => {
    const tiff = await sharp({ create: { width: 40, height: 60, channels: 3, background: "#fff" } }).tiff().toBuffer();
    const rendered = await renderDocument(tiff, { dpi: 200 });
    expect(rendered.fileType).toBe("tiff");
    expect(rendered.pages).toHaveLength(1);
    expect(rendered.pages[0]).toMatchObject({ pageNumber: 1, widthPx: 40, heightPx: 60, mediaType: "image/png" });
  });
});

describe("fitImage", () => {
  it("passes small images through and downscales large ones to the limits", async () => {
    const data = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#fff" } }).png().toBuffer();
    const page = { pageNumber: 1, mediaType: "image/png" as const, data, widthPx: 3000, heightPx: 2000, dpi: 300 };
    const limits = {
      maxLongEdgePx: 2576,
      maxPixels: 3_750_000,
      maxBytes: 5 * 1024 * 1024,
      mediaTypes: ["image/png", "image/jpeg"] as const,
    };

    const fitted = await fitImage(page, limits);
    expect(fitted.mediaType).toBe("image/jpeg");
    expect(Math.max(fitted.widthPx, fitted.heightPx)).toBeLessThanOrEqual(2576);
    expect(fitted.widthPx * fitted.heightPx).toBeLessThanOrEqual(3_750_000);
    expect(fitted.dpi).toBeLessThan(300);

    const small = { ...page, widthPx: 100, heightPx: 100 };
    expect(await fitImage(small, limits)).toBe(small);
  });
});
