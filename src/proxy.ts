import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/session-proxy";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  // Everything except Next.js internals, static image files and the worker
  // endpoint, which has no browser session: it checks its own bearer secret
  // (see src/app/api/worker/route.ts).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/worker$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
