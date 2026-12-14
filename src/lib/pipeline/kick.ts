/**
 * Starts the worker inside the web server after a response has been sent, so
 * freshly queued documents begin processing at once without a second process.
 * The queue stays the source of truth: this is only a convenience on top of
 * `pnpm worker` and the scheduled /api/worker call, which pick up whatever a
 * kick did not finish.
 *
 * Turn it off (WORKER_INLINE=false) when jobs must run somewhere else, for
 * example on a machine inside the network that can reach local models.
 */
import "server-only";
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { getServerEnv } from "@/lib/config/env";
import { PgJobQueue } from "@/lib/jobs/pg-queue";
import { createLogger } from "@/lib/log";
import { createServiceClient } from "@/lib/supabase/service";
import { PIPELINE_STAGES } from "./stages";
import { SupabasePipelineStore } from "./supabase-store";
import { runWorker } from "./worker";

/** How long one kick keeps claiming jobs. Must fit in the page's maxDuration. */
const KICK_BUDGET_MS = 4 * 60 * 1000;

let active: Promise<void> | null = null;
let again = false;

async function drain(): Promise<void> {
  if (active) {
    // A drain is already running in this process; make sure it looks once more before stopping.
    again = true;
    return active;
  }
  active = (async () => {
    const env = getServerEnv();
    const db = createServiceClient();
    const workerId = `inline-${randomUUID().slice(0, 12)}`;
    const logger = createLogger({ worker: workerId });
    do {
      again = false;
      await runWorker({
        store: new SupabasePipelineStore(db, logger),
        queue: new PgJobQueue(db),
        stages: PIPELINE_STAGES,
        env,
        logger,
        workerId,
        concurrency: env.WORKER_CONCURRENCY,
        stopWhenIdle: true,
        deadline: Date.now() + KICK_BUDGET_MS,
      });
    } while (again);
  })()
    .catch((error: unknown) => {
      createLogger().error("worker.inline_failed", { error: String(error) });
    })
    .finally(() => {
      active = null;
    });
  return active;
}

/** Call from a server action after enqueueing jobs. Returns immediately. */
export function kickWorker(): void {
  if (!getServerEnv().WORKER_INLINE) return;
  after(() => drain());
}
