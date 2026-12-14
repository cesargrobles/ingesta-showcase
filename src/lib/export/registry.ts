/**
 * The export formats that exist. Adding one (an ERP's import layout, say) is
 * writing an Exporter and listing it here; the actions and the dialog pick it
 * up from this list.
 */
import { formatDateTime } from "@/lib/format";
import { csvExporter, csvSplitExporter } from "./csv";
import { goldExporter } from "./gold";
import { jsonExporter } from "./json";
import type { Exporter } from "./types";
import { xlsxExporter } from "./xlsx";

/** Formats a person can choose for a document or a batch. */
export const EXPORT_FORMATS = ["xlsx", "csv", "csv_split", "json"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** The gold set has one format of its own, fixed by the evaluation harness. */
export const GOLD_FORMAT = "gold";

export const EXPORTERS: Record<ExportFormat | typeof GOLD_FORMAT, Exporter> = {
  xlsx: xlsxExporter,
  csv: csvExporter,
  csv_split: csvSplitExporter,
  json: jsonExporter,
  gold: goldExporter,
};

/** A file name safe for any system: letters, digits, dashes. */
export function exportFilename(name: string, exportedAt: string, extension: string): string {
  const slug =
    name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\.[A-Za-z0-9]{1,5}$/, "")
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "export";
  // The moment as read in the office: "14/12/2026 14:05" → 20261214-1405
  const [date = "", time = ""] = formatDateTime(exportedAt).split(" ");
  const stamp = `${date.split("/").reverse().join("")}-${time.replace(":", "")}`;
  return `ingesta-${slug}-${stamp}.${extension}`;
}
