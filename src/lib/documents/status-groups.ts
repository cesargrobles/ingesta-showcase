/**
 * Statuses grouped the way people think about them. The dashboard's track,
 * its filter and its figures all use these groups; the precise status is
 * still shown on each row.
 */
import type { DocumentStatus } from "@/lib/domain/document";

export const STATUS_GROUPS = {
  working: ["uploaded", "preprocessing", "queued", "extracting"],
  review: ["extracted", "in_review"],
  validated: ["validated"],
  exported: ["exported"],
  illegible: ["illegible"],
  failed: ["failed"],
} as const satisfies Record<string, readonly DocumentStatus[]>;

export type StatusGroup = keyof typeof STATUS_GROUPS;

/** The groups in pipeline order: the main line first, then the two sidings. */
export const MAIN_LINE: readonly StatusGroup[] = ["working", "review", "validated", "exported"];
export const SIDINGS: readonly StatusGroup[] = ["illegible", "failed"];

/** Value of each group in the URL (`?estado=`). Spanish, because users see and share these links. */
export const STATUS_GROUP_SLUGS: Record<StatusGroup, string> = {
  working: "en-proceso",
  review: "por-revisar",
  validated: "validados",
  exported: "exportados",
  illegible: "ilegibles",
  failed: "errores",
};

export function statusGroupFromSlug(slug: string | undefined): StatusGroup | undefined {
  return (Object.keys(STATUS_GROUP_SLUGS) as StatusGroup[]).find((group) => STATUS_GROUP_SLUGS[group] === slug);
}

export function countGroup(byStatus: Partial<Record<DocumentStatus, number>>, group: StatusGroup): number {
  return STATUS_GROUPS[group].reduce((total, status) => total + (byStatus[status] ?? 0), 0);
}

export type Tone = "go" | "caution" | "stop" | "run" | "idle";

/**
 * Signal aspect of each status: petrol while the system works, amber when a
 * person has something to do, green when done, red when stopped.
 */
export const STATUS_TONE: Record<DocumentStatus, Tone> = {
  uploaded: "idle",
  preprocessing: "run",
  queued: "run",
  extracting: "run",
  extracted: "caution",
  in_review: "caution",
  validated: "go",
  exported: "go",
  illegible: "stop",
  split: "idle",
  failed: "stop",
  enriching: "run",
  enriched: "go",
  loading_erp: "run",
  loaded: "go",
};

export const GROUP_TONE: Record<StatusGroup, Tone> = {
  working: "run",
  review: "caution",
  validated: "go",
  exported: "go",
  illegible: "stop",
  failed: "stop",
};
