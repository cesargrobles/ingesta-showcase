import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { es } from "@/i18n/es";
import { getCurrentUser } from "@/lib/auth/session";
import { getServerEnv } from "@/lib/config/env";
import { allowedResidencies, defaultExtractorIds, extractorBlocker, listExtractorProfiles } from "@/lib/config/extractors";
import { loadSettings, loadCompanyEntities } from "@/lib/config/settings-store";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: es.settings.title };

const t = es.settings;

/**
 * Read-only view of the effective configuration. API keys are never shown:
 * a profile only says whether its key is present on the server.
 */
export default async function SettingsPage() {
  await getCurrentUser();

  const supabase = await createClient();
  const [settings, entities] = await Promise.all([loadSettings(supabase), loadCompanyEntities(supabase)]);
  const env = getServerEnv();

  const profiles = listExtractorProfiles(settings, env);
  const defaults = defaultExtractorIds(settings, env);
  const allowed = allowedResidencies(settings, env);
  const vatRates = [...settings.validation.validVatRates, ...settings.validation.extraVatRates];

  return (
    <>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      <div className="max-w-4xl space-y-8 p-6">
        <p className="text-sm text-muted-foreground">{t.readOnly}</p>

        <Section title={t.extractors.title}>
          {profiles.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.extractors.empty}</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {profiles.map((profile) => {
                const blocker = extractorBlocker(profile, settings, env);
                const model = profile.llm?.model ?? profile.llamaparse?.tier;
                return (
                  <li key={profile.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm">
                    <span className="font-medium">{profile.label}</span>
                    {profile.id === defaults.primary && <Badge variant="secondary">{t.extractors.defaultBadge}</Badge>}
                    {profile.id === defaults.secondary && (
                      <Badge variant="secondary">{t.extractors.secondaryBadge}</Badge>
                    )}
                    <span className="text-muted-foreground">
                      {es.extractorKind[profile.kind]}
                      {model ? ` · ${t.extractors.model}: ${model}` : ""}
                      {` · ${es.dataResidency[profile.dataResidency]}`}
                    </span>
                    <span className="ml-auto">
                      {blocker ? (
                        <Badge variant="destructive">{es.extractorBlocker[blocker.code]}</Badge>
                      ) : (
                        <Badge variant="outline">{t.extractors.available}</Badge>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        <Section title={t.residency.title}>
          <Rows>
            <Row label={t.residency.allowed}>{allowed.map((item) => es.dataResidency[item]).join(", ")}</Row>
            <Row label={t.residency.envCap}>
              {env.ALLOWED_DATA_RESIDENCY
                ? env.ALLOWED_DATA_RESIDENCY.map((item) => es.dataResidency[item]).join(", ")
                : t.residency.envCapNone}
            </Row>
            <Row label={t.consensus.title}>
              {settings.extraction.consensusEnabled ? t.consensus.enabled : t.consensus.disabled}
            </Row>
          </Rows>
        </Section>

        <Section title={t.preprocess.title}>
          <Rows>
            <Row label={t.preprocess.renderDpi}>{settings.preprocess.renderDpi} ppp</Row>
            <Row label={t.preprocess.legibility}>{formatNumber(settings.preprocess.legibilityThreshold)}</Row>
            <Row label={t.preprocess.split}>
              {settings.preprocess.splitMultipleDocuments ? es.common.yes : es.common.no}
            </Row>
          </Rows>
        </Section>

        <Section title={t.confidence.title}>
          <Rows>
            <Row label={t.confidence.high}>{formatNumber(settings.confidence.high)}</Row>
            <Row label={t.confidence.medium}>{formatNumber(settings.confidence.medium)}</Row>
          </Rows>
        </Section>

        <Section title={t.validation.title}>
          <Rows>
            <Row label={t.validation.amountTolerance}>
              {formatNumber(Number(settings.validation.amountTolerance))} €
            </Row>
            <Row label={t.validation.vatRates}>{vatRates.map((rate) => `${formatNumber(rate)} %`).join(", ")}</Row>
            <Row label={t.validation.maxAge}>
              {settings.validation.maxDocumentAgeYears} {t.validation.years}
            </Row>
          </Rows>
        </Section>

        <Section title={t.patterns.title}>
          <Rows>
            <Row label={t.patterns.orderNumber}>
              <code className="font-mono text-xs">{settings.patterns.orderNumber}</code>
            </Row>
            <Row label={t.patterns.obra}>
              <code className="font-mono text-xs">{settings.patterns.obra}</code>
            </Row>
          </Rows>
        </Section>

        <Section title={t.gold.title}>
          <Rows>
            <Row label={t.gold.testFrom}>
              {settings.gold.testSplitFrom ? formatDate(settings.gold.testSplitFrom) : es.common.notSet}
            </Row>
          </Rows>
        </Section>

        <Section title={t.entities.title} help={t.entities.help}>
          {entities.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.entities.empty}</p>
          ) : (
            <Rows>
              {entities.map((entity) => (
                <Row key={entity.id} label={entity.name}>
                  <span className="font-mono text-xs">{entity.nif}</span>
                </Row>
              ))}
            </Rows>
          )}
        </Section>
      </div>
    </>
  );
}

const numberFormat = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 3 });

function formatNumber(value: number) {
  return numberFormat.format(value);
}

/** ISO date (yyyy-mm-dd) → dd/mm/aaaa, without going through a time zone. */
function formatDate(isoDate: string) {
  const [year, month, day] = isoDate.split("-");
  return `${day}/${month}/${year}`;
}

function Section({ title, help, children }: { title: string; help?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        {help && <p className="text-sm text-muted-foreground">{help}</p>}
      </div>
      {children}
    </section>
  );
}

function Rows({ children }: { children: React.ReactNode }) {
  return <dl className="divide-y rounded-md border text-sm">{children}</dl>;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-3 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right tabular-nums">{children}</dd>
    </div>
  );
}
