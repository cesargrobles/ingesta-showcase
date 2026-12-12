import type { PipelineStageId } from "@/lib/domain/document";

/**
 * The four phases the user sees in the stepper. `preprocess` is an internal
 * stage that runs between upload and extract, so it has no step of its own.
 * Phases with `available: false` are shown disabled ("Próximamente").
 */
export const USER_PHASES = [
  { id: "upload", available: true },
  { id: "extract", available: true },
  { id: "enrich", available: false },
  { id: "erp_load", available: false },
] as const satisfies ReadonlyArray<{ id: PipelineStageId; available: boolean }>;

export type UserPhaseId = (typeof USER_PHASES)[number]["id"];
