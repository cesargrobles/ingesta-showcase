/**
 * The worker: claims jobs from the queue and runs the matching stage. The
 * same loop serves the long-running local process (`pnpm worker`) and the
 * serverless route, which runs it until a deadline.
 *
 * Failure handling, per job:
 *   - a retryable failure puts the job back with exponential backoff;
 *   - a permanent failure, or a retryable one with no attempts left, moves the
 *     document to `failed` with an error code;
 *   - nothing a job does can stop the loop, so one bad document never blocks
 *     the rest of a batch.
 */
import type { ServerEnv } from "@/lib/config/env";
import type { DocumentStatus } from "@/lib/domain/document";
import { IN_PROGRESS_STATUSES } from "@/lib/domain/status";
import { createExtractor, createPageAnalyzer } from "@/lib/extraction/factory";
import { retryDelaySeconds, type Job, type JobQueue } from "@/lib/jobs/queue";
import type { Logger } from "@/lib/log";
import { toStageError, type DocumentErrorCode } from "./errors";
import type { PipelineStage, StageContext } from "./stage";
import { StatusConflictError, type PipelineStore } from "./store";
import { createWordReader } from "@/lib/source/word-reader";

export interface WorkerOptions {
  store: PipelineStore;
  queue: JobQueue;
  stages: readonly PipelineStage[];
  env: ServerEnv;
  logger: Logger;
  /** Identifies this worker in job leases. Must be unique per process. */
  workerId: string;
  /** Jobs run at the same time. */
  concurrency?: number;
  /** A job not finished or renewed within this time is given to another worker. */
  leaseSeconds?: number;
  /** A job running longer than this is aborted and retried. */
  jobTimeoutMs?: number;
  /** Wait between polls when the queue is empty. */
  pollIntervalMs?: number;
  /** Return once nothing is running and nothing can be claimed, instead of polling. */
  stopWhenIdle?: boolean;
  /** Epoch ms after which no new job is claimed (serverless time limit). */
  deadline?: number;
  /** Stops claiming; running jobs are aborted. */
  signal?: AbortSignal;
  /** Overrides for tests. */
  dependencies?: Partial<Pick<StageContext, "createExtractor" | "createPageAnalyzer" | "createWordReader" | "readApiKey" | "today">>;
  sleep?: (ms: number) => Promise<void>;
}

export interface WorkerSummary {
  succeeded: number;
  retried: number;
  failed: number;
}

function madridToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function runWorker(options: WorkerOptions): Promise<WorkerSummary> {
  const { store, queue, stages, logger, workerId } = options;
  const concurrency = options.concurrency ?? 2;
  const leaseSeconds = options.leaseSeconds ?? 600;
  const jobTimeoutMs = options.jobTimeoutMs ?? 9 * 60 * 1000;
  const pollIntervalMs = options.pollIntervalMs ?? 2000;
  const sleep = options.sleep ?? defaultSleep;
  const types = stages.map((stage) => stage.type);
  const summary: WorkerSummary = { succeeded: 0, retried: 0, failed: 0 };
  const running = new Set<Promise<void>>();

  /** Moves a document a job gave up on to `failed`. */
  const failDocument = async (job: Job, stage: PipelineStage | undefined, code: DocumentErrorCode) => {
    if (!job.documentId) return;
    try {
      const doc = await store.getDocument(job.documentId);
      if (!doc || !IN_PROGRESS_STATUSES.includes(doc.status as DocumentStatus)) return;
      await store.transitionDocument({
        id: doc.id,
        from: doc.status as DocumentStatus,
        to: "failed",
        patch: { error_message: code, failed_stage: stage?.phase ?? null },
        reason: code,
      });
    } catch (error) {
      // Someone else moved the document meanwhile: nothing left to mark.
      if (!(error instanceof StatusConflictError)) {
        logger.error("worker.fail_document_error", { jobId: job.id, documentId: job.documentId, error: String(error) });
      }
    }
  };

  const process = async (job: Job) => {
    const log = logger.child({ jobId: job.id, jobType: job.type, documentId: job.documentId, attempt: job.attempts });
    const stage = stages.find((candidate) => candidate.type === job.type);
    const abort = new AbortController();
    const onStop = () => abort.abort();
    options.signal?.addEventListener("abort", onStop, { once: true });
    const timeout = setTimeout(() => abort.abort(), jobTimeoutMs);
    // Heartbeat: keep the lease while the job runs; stop the job if the lease is lost.
    const heartbeat = setInterval(
      () => {
        queue.extendLease(job, workerId, leaseSeconds).then(
          (held) => {
            if (!held) abort.abort();
          },
          (error) => log.warn("worker.heartbeat_failed", { error: String(error) }),
        );
      },
      Math.max(1000, (leaseSeconds * 1000) / 3),
    );

    const started = Date.now();
    try {
      if (!stage) throw new Error(`No stage handles jobs of type "${job.type}"`);
      await stage.run(job, {
        store,
        queue,
        env: options.env,
        signal: abort.signal,
        logger: log,
        createExtractor: options.dependencies?.createExtractor ?? createExtractor,
        createPageAnalyzer: options.dependencies?.createPageAnalyzer ?? createPageAnalyzer,
        createWordReader: options.dependencies?.createWordReader ?? createWordReader,
        readApiKey: options.dependencies?.readApiKey,
        today: options.dependencies?.today ?? madridToday,
      });
      await queue.complete(job, workerId);
      summary.succeeded += 1;
      log.info("job.succeeded", { durationMs: Date.now() - started });
    } catch (error) {
      // A status conflict means another delivery of the job got there first.
      const failure = toStageError(error);
      const retry = stage !== undefined && failure.retryable;
      const outcome = await queue
        .fail(job, workerId, { error: `${failure.code}: ${failure.message}`, retry, delaySeconds: retryDelaySeconds(job.attempts) })
        .catch((failError: unknown) => {
          log.error("worker.fail_job_error", { error: String(failError) });
          return "lost" as const;
        });
      if (outcome === "retrying") {
        summary.retried += 1;
        log.warn("job.retrying", { code: failure.code, durationMs: Date.now() - started });
      } else if (outcome === "dead") {
        summary.failed += 1;
        await failDocument(job, stage, failure.code);
        log.error("job.failed", { code: failure.code, durationMs: Date.now() - started });
      } else {
        log.warn("job.lost", { code: failure.code });
      }
    } finally {
      clearInterval(heartbeat);
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", onStop);
    }
  };

  const stopping = () => options.signal?.aborted === true || (options.deadline !== undefined && Date.now() >= options.deadline);

  while (!stopping()) {
    try {
      // Jobs whose worker died with no attempts left never reach a stage again.
      for (const dead of await queue.reapDead()) {
        summary.failed += 1;
        await failDocument(dead, stages.find((stage) => stage.type === dead.type), "worker_lost");
        logger.error("job.reaped", { jobId: dead.id, jobType: dead.type, documentId: dead.documentId });
      }

      const free = concurrency - running.size;
      const claimed = free > 0 ? await queue.claim(workerId, { limit: free, leaseSeconds, types }) : [];
      for (const job of claimed) {
        const task = process(job).finally(() => running.delete(task));
        running.add(task);
      }

      if (claimed.length === 0) {
        if (running.size === 0) {
          if (options.stopWhenIdle) break;
          await sleep(pollIntervalMs);
        } else {
          // Wake up as soon as a slot frees, or after a poll interval to look for new work.
          await Promise.race([...running, sleep(pollIntervalMs)]);
        }
      }
    } catch (error) {
      // The queue itself is unreachable: wait and try again rather than die.
      logger.error("worker.loop_error", { error: String(error) });
      await sleep(pollIntervalMs);
    }
  }

  await Promise.all(running);
  return summary;
}
