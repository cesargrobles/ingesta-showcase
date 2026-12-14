"use server";

/**
 * What an administrator can change from Ajustes. Every action checks the
 * administrator role first, then writes with the service-role client and
 * leaves an audit entry.
 *
 * API keys are never read into a response: a profile only names the env var
 * that holds its key, and the connection test reports success or the kind of
 * failure, nothing else.
 */
import { refresh } from "next/cache";
import { z } from "zod";
import { es } from "@/i18n/es";
import { ForbiddenError, requireAdmin, type CurrentUser } from "@/lib/auth/session";
import { getServerEnv } from "@/lib/config/env";
import { ExtractorPolicyError, resolveExtractor } from "@/lib/config/extractors";
import { appSettingsSchema } from "@/lib/config/settings";
import { loadSettings, saveSettings } from "@/lib/config/settings-store";
import { createLlmProvider } from "@/lib/extraction/llm/factory";
import { ProviderError } from "@/lib/extraction/llm/provider";
import { isValidSpanishTaxId, normalizeTaxId } from "@/lib/extraction/tax-id";
import { ExtractionError } from "@/lib/extraction/types";
import { createServiceClient } from "@/lib/supabase/service";

export type SettingsResult<T = object> = ({ ok: true } & T) | { ok: false; error: string; fields?: Record<string, string> };

async function admin(): Promise<CurrentUser | null> {
  try {
    return await requireAdmin();
  } catch (error) {
    if (error instanceof ForbiddenError) return null;
    throw error;
  }
}

/** Spanish message for a field that failed validation, by its path in the settings. */
function fieldMessage(path: string): string {
  const { errors } = es.settings;
  if (path in errors.byField) return errors.byField[path as keyof typeof errors.byField];
  if (/^extractors\.\d+\.id$/.test(path)) return errors.extractorId;
  if (/^extractors\.\d+\.(llm|transcriber)\.apiKeyEnv$/.test(path)) return errors.apiKeyEnv;
  if (/^extractors\.\d+\.(llm|transcriber)\.baseUrl$/.test(path)) return errors.baseUrl;
  if (/^extractors\.\d+\.pricing\./.test(path)) return errors.price;
  return errors.invalidValue;
}

export async function saveSettingsAction(input: unknown): Promise<SettingsResult> {
  const user = await admin();
  if (!user) return { ok: false, error: es.settings.errors.forbidden };

  const parsed = appSettingsSchema.safeParse(input);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const path = issue.path.join(".");
      fields[path] ??= fieldMessage(path);
    }
    return { ok: false, error: es.settings.errors.invalid, fields };
  }

  try {
    await saveSettings(createServiceClient(), user.id, parsed.data);
  } catch {
    return { ok: false, error: es.settings.errors.saveFailed };
  }
  refresh();
  return { ok: true };
}

/** Asks the model for a one-word JSON answer, to prove the endpoint, the model name and the key work. */
export async function testExtractorAction(profileId: string): Promise<SettingsResult<{ model: string; latencyMs: number }>> {
  if (!(await admin())) return { ok: false, error: es.settings.errors.forbidden };
  const { test } = es.settings;

  let profile;
  try {
    profile = resolveExtractor(profileId, await loadSettings(createServiceClient()), getServerEnv());
  } catch (error) {
    if (error instanceof ExtractorPolicyError) return { ok: false, error: es.extractorBlocker[error.code] };
    throw error;
  }
  if (profile.kind !== "llm" || !profile.llm) return { ok: false, error: test.notTestable };

  try {
    const response = await createLlmProvider(profile.llm).generateStructured({
      system: "You are a connection test. Answer with the JSON object and nothing else.",
      content: [{ type: "text", text: 'Reply with {"ok": true}.' }],
      jsonSchema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false },
      maxOutputTokens: 2000,
    });
    return { ok: true, model: response.servedModel, latencyMs: response.latencyMs };
  } catch (error) {
    if (error instanceof ProviderError) return { ok: false, error: test.failures[error.kind] };
    if (error instanceof ExtractionError) return { ok: false, error: es.extractionError[error.code] };
    return { ok: false, error: test.failures.network };
  }
}

const entitySchema = z.object({ name: z.string().trim().min(1).max(120), nif: z.string().trim().min(1).max(20) });

/** Adds one of Acme's own entities. Its tax id is then never accepted as a supplier's. */
export async function addEntityAction(input: z.input<typeof entitySchema>): Promise<SettingsResult> {
  const user = await admin();
  if (!user) return { ok: false, error: es.settings.errors.forbidden };
  const parsed = entitySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: es.settings.entities.errors.required };
  const nif = normalizeTaxId(parsed.data.nif);
  if (!isValidSpanishTaxId(nif)) return { ok: false, error: es.settings.entities.errors.invalidNif };

  const db = createServiceClient();
  const { data, error } = await db.from("company_entities").insert({ name: parsed.data.name, nif }).select("id").single();
  if (error) return { ok: false, error: error.code === "23505" ? es.settings.entities.errors.duplicate : es.settings.errors.saveFailed };
  await db.from("audit_log").insert({ actor_id: user.id, action: "company_entity.added", entity_type: "company_entity", entity_id: data.id, details: { nif } });
  refresh();
  return { ok: true };
}

export async function setEntityActiveAction(id: string, active: boolean): Promise<SettingsResult> {
  const user = await admin();
  if (!user) return { ok: false, error: es.settings.errors.forbidden };
  if (!z.uuid().safeParse(id).success) return { ok: false, error: es.settings.errors.saveFailed };

  const db = createServiceClient();
  const { error } = await db.from("company_entities").update({ active }).eq("id", id);
  if (error) return { ok: false, error: es.settings.errors.saveFailed };
  await db.from("audit_log").insert({
    actor_id: user.id,
    action: active ? "company_entity.activated" : "company_entity.deactivated",
    entity_type: "company_entity",
    entity_id: id,
  });
  refresh();
  return { ok: true };
}
