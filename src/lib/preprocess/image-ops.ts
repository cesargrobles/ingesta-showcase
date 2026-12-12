/**
 * Local image operations for stage 0. No model involved: hashing files,
 * rotating pages and spotting blank pages.
 */
import { createHash } from "node:crypto";
import sharp from "sharp";
import type { PageImage } from "@/lib/extraction/types";
import type { RotationDegrees } from "./page-analysis";

/** SHA-256 of a file, hex. Used to detect exact duplicates. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Rotates a page clockwise by 90, 180 or 270 degrees. 0 returns the page untouched. */
export async function rotatePage(page: PageImage, degrees: RotationDegrees): Promise<PageImage> {
  if (degrees === 0) return page;
  const { data, info } = await sharp(page.data).rotate(degrees).png().toBuffer({ resolveWithObject: true });
  return { ...page, mediaType: "image/png", data, widthPx: info.width, heightPx: info.height };
}

export interface InkMetrics {
  /** Share of pixels clearly darker than the paper (0–1). */
  inkRatio: number;
  /** Standard deviation of luminance (0–255). */
  contrast: number;
}

const METRICS_WIDTH = 400;
/** A pixel counts as ink when it is this much darker than the paper. */
const INK_DARKNESS = 60;

export async function inkMetrics(page: PageImage): Promise<InkMetrics> {
  const { data } = await sharp(page.data)
    .flatten({ background: "#ffffff" })
    .greyscale()
    .resize({ width: METRICS_WIDTH })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const histogram = new Array<number>(256).fill(0);
  let sum = 0;
  for (const value of data) {
    histogram[value] += 1;
    sum += value;
  }
  // The paper is the most common luminance among the bright half.
  let paper = 255;
  for (let value = 128; value < 256; value += 1) {
    if (histogram[value] > histogram[paper]) paper = value;
  }
  const mean = sum / data.length;
  let ink = 0;
  let squares = 0;
  for (let value = 0; value < 256; value += 1) {
    if (value < paper - INK_DARKNESS) ink += histogram[value];
    squares += histogram[value] * (value - mean) ** 2;
  }
  return { inkRatio: ink / data.length, contrast: Math.sqrt(squares / data.length) };
}

/** Below this share of ink a page is blank: even a lone signature covers more. */
const BLANK_INK_RATIO = 0.0005;

export function isBlank(metrics: InkMetrics): boolean {
  return metrics.inkRatio < BLANK_INK_RATIO;
}
