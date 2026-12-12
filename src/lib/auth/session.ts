import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { z } from "zod";
import { USER_ROLES, type UserRole } from "@/lib/domain/document";
import { createClient } from "@/lib/supabase/server";

/** The narrow view of the user that the rest of the app (and the client) may see. */
export type CurrentUser = {
  id: string;
  email: string;
  fullName: string | null;
  role: UserRole;
};

type SessionState =
  | { status: "anonymous" }
  | { status: "inactive" }
  | { status: "active"; user: CurrentUser };

const profileSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  full_name: z.string().nullable(),
  role: z.enum(USER_ROLES),
  active: z.boolean(),
});

/**
 * Reads and verifies the session once per request. `getClaims()` checks the
 * token's signature; the profile query then runs as that user under RLS.
 */
export const readSession = cache(async (): Promise<SessionState> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (error || !userId) return { status: "anonymous" };

  const { data: row, error: profileError } = await supabase
    .from("profiles")
    .select("id, email, full_name, role, active")
    .eq("id", userId)
    .maybeSingle();
  if (profileError) throw new Error(`Could not load the user profile: ${profileError.message}`);

  const profile = profileSchema.safeParse(row);
  if (!profile.success || !profile.data.active) return { status: "inactive" };

  return {
    status: "active",
    user: {
      id: profile.data.id,
      email: profile.data.email,
      fullName: profile.data.full_name,
      role: profile.data.role,
    },
  };
});

/**
 * The signed-in, active user. Redirects otherwise. Call it in every page and
 * every server action: a layout check does not protect the pages below it.
 */
export async function getCurrentUser(): Promise<CurrentUser> {
  const session = await readSession();
  if (session.status === "anonymous") redirect("/login");
  if (session.status === "inactive") redirect("/acceso-denegado");
  return session.user;
}

export class ForbiddenError extends Error {
  constructor() {
    super("This action requires the administrator role");
    this.name = "ForbiddenError";
  }
}

/** Like getCurrentUser, but only for administrators. */
export async function requireAdmin(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (user.role !== "admin") throw new ForbiddenError();
  return user;
}
