"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { es } from "@/i18n/es";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/supabase/session-proxy";

export type SignInState = { error: string | null };

const credentialsSchema = z.object({
  email: z.email(),
  password: z.string().min(1),
});

export async function signIn(_previous: SignInState, formData: FormData): Promise<SignInState> {
  const credentials = credentialsSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!credentials.success) return { error: es.auth.errors.invalidInput };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(credentials.data);
  if (error) {
    // Same message for "no such user" and "wrong password".
    const known = error.code === "invalid_credentials" || error.status === 400;
    return { error: known ? es.auth.errors.invalidCredentials : es.auth.errors.unavailable };
  }

  redirect(safeNextPath(formData.get("next")));
}

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
