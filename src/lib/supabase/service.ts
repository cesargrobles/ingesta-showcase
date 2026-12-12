import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getServerEnv } from "@/lib/config/env";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Service-role client. It bypasses RLS, so:
 *   - use it only in server code (server actions, route handlers, the worker,
 *     scripts), and only AFTER checking who the user is and what they may do;
 *   - never pass it, or anything read with it, to the browser unchecked.
 *
 * Not marked `server-only` because the worker and the scripts run outside
 * Next.js; the guard below and the non-public env var keep it off the client.
 */
export type ServiceClient = SupabaseClient<Database>;

export function createServiceClient(): ServiceClient {
  if (typeof window !== "undefined") {
    throw new Error("The service-role client must never be created in the browser");
  }
  const env = getServerEnv();
  return createClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
