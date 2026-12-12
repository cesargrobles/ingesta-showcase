/**
 * The stages the worker runs, by job type. Later phases (enrich, ERP load)
 * are added to this list.
 */
import type { PipelineStage } from "../stage";
import { extractStage } from "./extract-stage";
import { preprocessStage } from "./preprocess-stage";

export const PIPELINE_STAGES: readonly PipelineStage[] = [preprocessStage, extractStage];
