/**
 * JobQueue on the `jobs` table. Claiming, finishing and failing go through
 * SQL functions (see the migrations), so they are atomic and use the
 * database's clock: several workers can run at once without stepping on each
 * other. Needs the service-role client.
 */
import type { ServiceClient } from "@/lib/supabase/service";
import type { Json, Tables } from "@/lib/supabase/database.types";
import type { EnqueueInput, EnqueueResult, FailResult, Job, JobQueue } from "./queue";

const UNIQUE_VIOLATION = "23505";
const DEFAULT_MAX_ATTEMPTS = 3;

function toJob(row: Tables<"jobs">): Job {
  const payload = row.payload;
  return {
    id: row.id,
    type: row.type,
    documentId: row.document_id,
    payload: payload && typeof payload === "object" && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {},
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    createdAt: row.created_at,
  };
}

export class PgJobQueue implements JobQueue {
  constructor(private readonly db: ServiceClient) {}

  async enqueue(input: EnqueueInput): Promise<EnqueueResult> {
    const { error } = await this.db.from("jobs").insert({
      type: input.type,
      document_id: input.documentId,
      payload: (input.payload ?? {}) as Json,
      priority: input.priority ?? 0,
      max_attempts: input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
    });
    if (!error) return "enqueued";
    // The unique index allows one live job per document and type.
    if (error.code === UNIQUE_VIOLATION) return "already_queued";
    throw new Error(`Could not enqueue a ${input.type} job: ${error.message}`);
  }

  async claim(workerId: string, options: { limit: number; leaseSeconds: number; types?: readonly string[] }): Promise<Job[]> {
    const { data, error } = await this.db.rpc("claim_jobs", {
      p_worker_id: workerId,
      p_limit: options.limit,
      p_lease_seconds: options.leaseSeconds,
      p_types: options.types ? [...options.types] : undefined,
    });
    if (error) throw new Error(`Could not claim jobs: ${error.message}`);
    return (data ?? []).map(toJob);
  }

  async complete(job: Job, workerId: string): Promise<boolean> {
    const { data, error } = await this.db.rpc("complete_job", { p_job_id: job.id, p_worker_id: workerId });
    if (error) throw new Error(`Could not complete job ${job.id}: ${error.message}`);
    return data === true;
  }

  async fail(job: Job, workerId: string, failure: { error: string; retry: boolean; delaySeconds: number }): Promise<FailResult> {
    const { data, error } = await this.db.rpc("fail_job", {
      p_job_id: job.id,
      p_worker_id: workerId,
      p_error: failure.error,
      p_retry: failure.retry,
      p_delay_seconds: Math.round(failure.delaySeconds),
    });
    if (error) throw new Error(`Could not record the failure of job ${job.id}: ${error.message}`);
    const row = data?.[0];
    if (!row) return "lost";
    return row.status === "pending" ? "retrying" : "dead";
  }

  async extendLease(job: Job, workerId: string, leaseSeconds: number): Promise<boolean> {
    const { data, error } = await this.db.rpc("extend_job_lease", {
      p_job_id: job.id,
      p_worker_id: workerId,
      p_lease_seconds: leaseSeconds,
    });
    if (error) throw new Error(`Could not extend the lease of job ${job.id}: ${error.message}`);
    return data === true;
  }

  async reapDead(): Promise<Job[]> {
    const { data, error } = await this.db.rpc("reap_dead_jobs");
    if (error) throw new Error(`Could not reap dead jobs: ${error.message}`);
    return (data ?? []).map(toJob);
  }
}
