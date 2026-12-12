/**
 * Creates an Ingesta user (sign-up is disabled: access is invite-only).
 * The first user ever created becomes the administrator.
 *
 *   pnpm user:create --email ana@example.com --name "Ana García"
 *   pnpm user:create --email ana@example.com --name "Ana García" --password "..."
 *
 * Without --password a random one is generated and printed once.
 */
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { config } from "dotenv";

config({ path: [".env.local", ".env"], quiet: true });

async function main() {
  const { values } = parseArgs({
    options: {
      email: { type: "string" },
      name: { type: "string" },
      password: { type: "string" },
    },
  });

  if (!values.email || !values.name) {
    console.error('Usage: pnpm user:create --email <email> --name "<full name>" [--password <password>]');
    process.exit(1);
  }

  // Imported after dotenv has loaded the env file.
  const { createServiceClient } = await import("@/lib/supabase/service");
  const supabase = createServiceClient();

  const generated = !values.password;
  const password = values.password ?? randomBytes(15).toString("base64url");

  const { data, error } = await supabase.auth.admin.createUser({
    email: values.email,
    password,
    email_confirm: true,
    user_metadata: { full_name: values.name },
  });
  if (error || !data.user) {
    console.error(`Could not create the user: ${error?.message ?? "unknown error"}`);
    process.exit(1);
  }

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", data.user.id).maybeSingle();

  console.log(`User created: ${values.email} (role: ${profile?.role ?? "unknown"})`);
  if (generated) console.log(`Temporary password (shown only once): ${password}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
