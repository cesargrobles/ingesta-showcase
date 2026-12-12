/**
 * Fits a page image to what a provider accepts: downscales to its long-edge
 * and pixel limits and re-encodes as JPEG until it is under the byte limit.
 * Pages already within limits are passed through untouched.
 */
import sharp from "sharp";
import type { ImageMediaType, PageImage } from "@/lib/extraction/types";

export interface ImageLimits {
  maxLongEdgePx: number;
  maxPixels: number;
  maxBytes: number;
  mediaTypes: readonly ImageMediaType[];
}

const START_QUALITY = 90;
const MIN_QUALITY = 50;

export async function fitImage(page: PageImage, limits: ImageLimits): Promise<PageImage> {
  const scale = Math.min(
    1,
    limits.maxLongEdgePx / Math.max(page.widthPx, page.heightPx),
    Math.sqrt(limits.maxPixels / (page.widthPx * page.heightPx)),
  );
  if (scale === 1 && limits.mediaTypes.includes(page.mediaType) && page.data.length <= limits.maxBytes) {
    return page;
  }
  if (!limits.mediaTypes.includes("image/jpeg")) {
    throw new Error("The provider accepts no JPEG images; cannot re-encode the page");
  }

  const width = Math.max(1, Math.floor(page.widthPx * scale));
  const height = Math.max(1, Math.floor(page.heightPx * scale));
  for (let quality = START_QUALITY; quality >= MIN_QUALITY; quality -= 10) {
    const data = await sharp(page.data)
      .resize(width, height, { fit: "fill" })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer();
    if (data.length <= limits.maxBytes) {
      return {
        ...page,
        mediaType: "image/jpeg",
        data,
        widthPx: width,
        heightPx: height,
        dpi: page.dpi === null ? null : Math.round(page.dpi * scale),
      };
    }
  }
  throw new Error(`Page ${page.pageNumber} is still larger than ${limits.maxBytes} bytes at the lowest quality`);
}
