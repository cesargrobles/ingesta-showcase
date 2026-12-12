/**
 * The pipeline worker as an HTTP endpoint, for serverless hosting: a scheduler
 * calls it every minute or so and it processes queued jobs until the queue is
 * empty or its time is nearly up. It is the same loop as `pnpm worker`.
 *
 * It is not behind the session proxy (no browser calls it), so it checks a
 * bearer secret itself. Without WORKER_SECRET (or CRON_SECRET) configured the
 * endpoint does not exist.
 */
import { randomUUID, timingSafeEqual } from "node:crypto";
import { getServerEnv } from "@/lib/config/env";
import { PgJobQueue } from "@/lib/jobs/pg-queue";
import { createLogger } from "@/lib/log";
import { PIPELINE_STAGES } from "@/lib/pipeline/stages";
import { SupabasePipelineStore } from "@/lib/pipeline/supabase-store";
import { runWorker } from "@/lib/pipeline/worker";
import { createServiceClient } from "@/lib/supabase/service";

/** Seconds the platform lets one invocation run. */
export const maxDuration = 300;
/** Stop claiming new jobs this long before the limit, so running ones can finish. */
const WIND_DOWN_MS = 75_000;

function authorized(request: Request, secret: string): boolean {
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function handle(request: Request): Promise<Response> {
  const env = getServerEnv();
  const secret = env.WORKER_SECRET ?? env.CRON_SECRET;
  if (!secret) return Response.json({ error: "not_found" }, { status: 404 });
  if (!authorized(request, secret)) return Response.json({ error: "unauthorized" }, { status: 401 });

  const db = createServiceClient();
  const workerId = `http-${randomUUID().slice(0, 12)}`;
  const logger = createLogger({ worker: workerId });
  const summary = await runWorker({
    store: new SupabasePipelineStore(db, logger),
    queue: new PgJobQueue(db),
    stages: PIPELINE_STAGES,
    env,
    logger,
    workerId,
    concurrency: env.WORKER_CONCURRENCY,
    stopWhenIdle: true,
    deadline: Date.now() + maxDuration * 1000 - WIND_DOWN_MS,
    // A job still running at the limit loses its lease and is picked up again.
    jobTimeoutMs: (maxDuration - 10) * 1000,
  });
  return Response.json(summary);
}

export const GET = handle;
export const POST = handle;
