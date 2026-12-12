/**
 * The job queue contract. Extraction never runs inside a user request: the
 * app enqueues jobs and a worker runs them. The pipeline only knows this
 * interface, so the mechanism (today a Postgres table, see pg-queue.ts) can
 * be swapped for a managed queue without touching the stages.
 *
 * Delivery is at-least-once: a job whose worker dies is claimed again after
 * its lease expires, so handlers must be safe to run twice.
 */
export const JOB_TYPES = ["preprocess", "extract"] as const;
export type JobType = (typeof JOB_TYPES)[number];

export interface Job {
  id: string;
  type: string;
  documentId: string | null;
  payload: Record<string, unknown>;
  /** Times the job has been claimed, including the current one. */
  attempts: number;
  maxAttempts: number;
  /** ISO timestamp. */
  createdAt: string;
}

export interface EnqueueInput {
  type: JobType;
  documentId: string;
  payload?: Record<string, unknown>;
  /** Higher runs first. */
  priority?: number;
  maxAttempts?: number;
}

export type EnqueueResult = "enqueued" | "already_queued";
/** "lost": the job was no longer held by this worker, so nothing was recorded. */
export type FailResult = "retrying" | "dead" | "lost";

export interface JobQueue {
  /** Adds a job. A document has at most one live job per type. */
  enqueue(input: EnqueueInput): Promise<EnqueueResult>;
  claim(workerId: string, options: { limit: number; leaseSeconds: number; types?: readonly string[] }): Promise<Job[]>;
  /** False when the job is no longer held by this worker. */
  complete(job: Job, workerId: string): Promise<boolean>;
  /** `error` must never contain document content. */
  fail(job: Job, workerId: string, failure: { error: string; retry: boolean; delaySeconds: number }): Promise<FailResult>;
  /** Heartbeat. False when the job is no longer held by this worker. */
  extendLease(job: Job, workerId: string, leaseSeconds: number): Promise<boolean>;
  /** Jobs whose worker died with no attempts left; they are marked dead and returned. */
  reapDead(): Promise<Job[]>;
}

const BASE_DELAY_SECONDS = 30;
const MAX_DELAY_SECONDS = 15 * 60;

/**
 * Exponential backoff with jitter: about 30 s, 2 min, 8 min… capped at 15 min.
 * `attempt` is the attempt that just failed (1-based). `random` is injectable
 * so tests are deterministic.
 */
export function retryDelaySeconds(attempt: number, random: () => number = Math.random): number {
  const exponential = Math.min(MAX_DELAY_SECONDS, BASE_DELAY_SECONDS * 4 ** Math.max(0, attempt - 1));
  // Between 75 % and 125 % of the nominal delay, so retries do not arrive together.
  return Math.round(exponential * (0.75 + random() * 0.5));
}
