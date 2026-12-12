import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@/lib/supabase/database.types";
import { getPublicEnv } from "@/lib/config/public-env";

/**
 * Supabase client for Client Components. It carries the signed-in user's
 * session, so RLS applies: the browser can only read (and subscribe to
 * Realtime changes), never write.
 */
export function createClient() {
  const env = getPublicEnv();
  return createBrowserClient<Database>(env.supabaseUrl, env.supabasePublishableKey);
}
