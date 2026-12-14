/**
 * A pipeline stage handles one type of job for one document. Stages are
 * pluggable: the worker is given a list of them, and later phases (enrich,
 * ERP load) add stages without changing the worker.
 *
 * A stage must be safe to run twice for the same document, because the queue
 * delivers at least once: check the document's status first, and make every
 * write an upsert or a compare-and-set.
 */
import type { ServerEnv } from "@/lib/config/env";
import { defaultExtractorIds, resolveExtractor } from "@/lib/config/extractors";
import type { AppSettings, ExtractorProfile, WordReaderId } from "@/lib/config/settings";
import type { PipelineStageId } from "@/lib/domain/document";
import type { Extractor } from "@/lib/extraction/types";
import type { Job, JobQueue, JobType } from "@/lib/jobs/queue";
import type { Logger } from "@/lib/log";
import type { PageAnalyzer } from "@/lib/preprocess/analyzer";
import type { WordReader } from "@/lib/source/word-reader";
import type { BatchRow, PipelineStore } from "./store";

export interface StageContext {
  store: PipelineStore;
  queue: JobQueue;
  env: ServerEnv;
  /** Aborted when the job times out or the worker loses its lease. */
  signal: AbortSignal;
  logger: Logger;
  createExtractor(profile: ExtractorProfile): Extractor;
  createPageAnalyzer(profile: ExtractorProfile): PageAnalyzer;
  /** Null when reading word positions is turned off. */
  createWordReader(id: WordReaderId): WordReader | null;
  /** Reads an API key by env var name. Injectable for tests. */
  readApiKey?: (envName: string) => string | null;
  /** Today in Spain as YYYY-MM-DD. */
  today(): string;
}

export interface PipelineStage {
  readonly type: JobType;
  /** Phase recorded as `failed_stage` when this stage fails a document. */
  readonly phase: PipelineStageId;
  run(job: Job, ctx: StageContext): Promise<void>;
}

/**
 * The extractor profile for a document: the job's own choice, else the
 * batch's, else the default from settings or env. Null when none is
 * configured. Throws ExtractorPolicyError when the chosen one may not run.
 */
export function resolveDocumentExtractor(
  ctx: StageContext,
  settings: AppSettings,
  batch: BatchRow | null,
  requestedId: string | null,
): ExtractorProfile | null {
  const id = requestedId ?? batch?.primary_extractor ?? defaultExtractorIds(settings, ctx.env).primary;
  if (!id) return null;
  return resolveExtractor(id, settings, ctx.env, ctx.readApiKey);
}

/**
 * The second extractor for consensus mode: the batch's own choice, else the
 * one in settings when consensus is turned on. Null when there is none or it
 * is the same as the first. Throws ExtractorPolicyError when it may not run.
 */
export function resolveSecondaryExtractor(
  ctx: StageContext,
  settings: AppSettings,
  batch: BatchRow | null,
  primary: ExtractorProfile,
): ExtractorProfile | null {
  const id = batch?.secondary_extractor ?? defaultExtractorIds(settings, ctx.env).secondary;
  if (!id || id === primary.id) return null;
  return resolveExtractor(id, settings, ctx.env, ctx.readApiKey);
}

export function payloadString(job: Job, key: string): string | null {
  const value = job.payload[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}
