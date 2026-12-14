import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { SettingsForm, type ProfileStatus } from "@/components/settings/settings-form";
import { es } from "@/i18n/es";
import { getCurrentUser } from "@/lib/auth/session";
import { getServerEnv } from "@/lib/config/env";
import { envExtractorProfile, extractorBlocker, listExtractorProfiles } from "@/lib/config/extractors";
import { loadSettings, loadCompanyEntities } from "@/lib/config/settings-store";
import { createClient } from "@/lib/supabase/server";
import { ExportGoldButton } from "@/components/export/export-dialog";

export const metadata: Metadata = { title: es.settings.title };

/**
 * Settings. Everyone signed in can read them; only administrators can change
 * them (the form is read-only otherwise, and every action checks the role
 * again on the server). No API key is ever sent to the browser: profiles only
 * carry the name of the env var that holds the key.
 */
export default async function SettingsPage() {
  const user = await getCurrentUser();
  const db = await createClient();
  const env = getServerEnv();
  const [settings, entities] = await Promise.all([loadSettings(db), loadCompanyEntities(db)]);

  const status: Record<string, ProfileStatus> = {};
  for (const profile of listExtractorProfiles(settings, env)) {
    status[profile.id] = { blocker: extractorBlocker(profile, settings, env)?.code ?? null };
  }

  return (
    <>
      {/* In the header, outside the settings form: any user may export the gold set, not only administrators. */}
      <PageHeader title={es.settings.title} subtitle={es.settings.subtitle} actions={<ExportGoldButton />} />
      <SettingsForm
        settings={settings}
        envProfile={envExtractorProfile(env)}
        status={status}
        envCap={env.ALLOWED_DATA_RESIDENCY ?? null}
        entities={entities}
        canEdit={user.role === "admin"}
      />
    </>
  );
}
