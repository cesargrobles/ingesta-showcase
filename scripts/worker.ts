/**
 * Runs the pipeline worker: claims jobs and runs stage 0 and extraction.
 *
 *   pnpm worker                  keep running and poll for new jobs (Ctrl+C to stop)
 *   pnpm worker --once           process what is queued, then exit
 *   pnpm worker --concurrency 4  jobs in parallel (default 2)
 *
 * Structured logs go to stderr (ids, codes and timings only, never document
 * content). This is the process to run inside the network when local models
 * are used; in the cloud the same loop runs from /api/worker.
 */
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { parseArgs } from "node:util";
import { config } from "dotenv";

config({ path: [".env.local", ".env"], quiet: true });

async function main() {
  const { values } = parseArgs({
    options: {
      once: { type: "boolean", default: false },
      concurrency: { type: "string", default: "2" },
    },
  });

  // Imported after dotenv has loaded the env file.
  const { getServerEnv } = await import("@/lib/config/env");
  const { createServiceClient } = await import("@/lib/supabase/service");
  const { PgJobQueue } = await import("@/lib/jobs/pg-queue");
  const { createLogger } = await import("@/lib/log");
  const { PIPELINE_STAGES } = await import("@/lib/pipeline/stages");
  const { SupabasePipelineStore } = await import("@/lib/pipeline/supabase-store");
  const { runWorker } = await import("@/lib/pipeline/worker");

  const env = getServerEnv();
  const db = createServiceClient();
  const workerId = `${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
  const logger = createLogger({ worker: workerId });

  const stop = new AbortController();
  let interrupted = false;
  process.on("SIGINT", () => {
    if (interrupted) process.exit(130);
    interrupted = true;
    console.error("Stopping: running jobs are aborted and will be retried. Press Ctrl+C again to force.");
    stop.abort();
  });
  process.on("SIGTERM", () => stop.abort());

  console.error(`Worker ${workerId} started (${values.once ? "once" : "polling"}, concurrency ${values.concurrency}).`);
  const summary = await runWorker({
    store: new SupabasePipelineStore(db, logger),
    queue: new PgJobQueue(db),
    stages: PIPELINE_STAGES,
    env,
    logger,
    workerId,
    concurrency: Math.max(1, Number(values.concurrency)),
    stopWhenIdle: values.once,
    signal: stop.signal,
  });
  console.error(`Worker stopped: ${summary.succeeded} job(s) succeeded, ${summary.retried} sent back to retry, ${summary.failed} failed.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
