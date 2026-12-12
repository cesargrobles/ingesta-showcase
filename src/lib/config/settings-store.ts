/**
 * Reads and writes the single `app_settings` row and the Acme entity list.
 * Reads work with a signed-in user's client (RLS allows SELECT). Writes need
 * the service-role client and must be called only after checking that the
 * actor is an administrator.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { appSettingsSchema, type AppSettings } from "@/lib/config/settings";

export class InvalidSettingsError extends Error {
  constructor(readonly problems: string[]) {
    super(`Stored settings are not valid:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    this.name = "InvalidSettingsError";
  }
}

function describeIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
}

/** Validates unknown input against the settings schema. */
export function parseSettings(input: unknown): AppSettings {
  const result = appSettingsSchema.safeParse(input ?? {});
  if (!result.success) throw new InvalidSettingsError(describeIssues(result.error));
  return result.data;
}

export async function loadSettings(client: SupabaseClient): Promise<AppSettings> {
  const { data, error } = await client.from("app_settings").select("data").eq("id", true).maybeSingle();
  if (error) throw new Error(`Could not load settings: ${error.message}`);
  return parseSettings(data?.data);
}

export async function saveSettings(
  serviceClient: SupabaseClient,
  actorId: string,
  input: unknown,
): Promise<AppSettings> {
  const settings = parseSettings(input);
  const { error } = await serviceClient
    .from("app_settings")
    .update({ data: settings, updated_by: actorId, updated_at: new Date().toISOString() })
    .eq("id", true);
  if (error) throw new Error(`Could not save settings: ${error.message}`);

  const { error: auditError } = await serviceClient.from("audit_log").insert({
    actor_id: actorId,
    action: "settings.updated",
    entity_type: "app_settings",
    entity_id: "default",
    details: { sections: Object.keys(settings) },
  });
  if (auditError) throw new Error(`Settings saved but the audit entry failed: ${auditError.message}`);

  return settings;
}

const companyEntitySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  nif: z.string(),
  active: z.boolean(),
});
export type CompanyEntity = z.infer<typeof companyEntitySchema>;

export async function loadCompanyEntities(client: SupabaseClient): Promise<CompanyEntity[]> {
  const { data, error } = await client.from("company_entities").select("id, name, nif, active").order("name");
  if (error) throw new Error(`Could not load Acme entities: ${error.message}`);
  return z.array(companyEntitySchema).parse(data ?? []);
}
