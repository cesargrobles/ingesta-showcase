import { createServerClient } from "@supabase/ssr";
import type { Database } from "@/lib/supabase/database.types";
import { NextResponse, type NextRequest } from "next/server";
import { getPublicEnv } from "@/lib/config/public-env";

const LOGIN_PATH = "/login";
const HOME_PATH = "/inicio";

/** Only same-site paths are accepted as a post-login destination. */
export function safeNextPath(value: unknown): string {
  if (typeof value !== "string") return HOME_PATH;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return HOME_PATH;
  if (value === LOGIN_PATH || value.startsWith(`${LOGIN_PATH}?`)) return HOME_PATH;
  return value;
}

/**
 * Runs on every request (see src/proxy.ts):
 *   1. refreshes the Supabase session cookie when it is about to expire;
 *   2. sends visitors without a session to the login page.
 *
 * This is a fast first check, not the security boundary. Pages and server
 * actions verify the user again (src/lib/auth/session.ts) and the database
 * enforces RLS on every query.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const env = getPublicEnv();
  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(env.supabaseUrl, env.supabasePublishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
      },
    },
  });

  // Do not run code between creating the client and this call: it is what
  // refreshes the session. getClaims() verifies the token's signature.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);

  const { pathname, search } = request.nextUrl;

  const redirectTo = (path: string) => {
    const redirect = NextResponse.redirect(new URL(path, request.url));
    // Keep any refreshed session cookies.
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  };

  if (!signedIn && pathname !== LOGIN_PATH) {
    const next = pathname === "/" ? "" : `?next=${encodeURIComponent(`${pathname}${search}`)}`;
    return redirectTo(`${LOGIN_PATH}${next}`);
  }
  if (signedIn && pathname === LOGIN_PATH) {
    return redirectTo(HOME_PATH);
  }
  return response;
}
