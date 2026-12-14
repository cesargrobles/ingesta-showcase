"use client";

import { useId, useState, useTransition } from "react";
import { PlusIcon } from "lucide-react";
import { toast } from "sonner";
import { Lamp } from "@/components/documents/status-lamp";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { es } from "@/i18n/es";
import type { ExtractorPolicyCode } from "@/lib/config/extractors";
import { LLM_PROVIDERS, REASONING_EFFORTS, type AppSettings, type ExtractorProfile } from "@/lib/config/settings";
import { addEntityAction, saveSettingsAction, setEntityActiveAction, testExtractorAction } from "@/lib/config/settings-actions";
import type { CompanyEntity } from "@/lib/config/settings-store";
import { DATA_RESIDENCIES, type DataResidency } from "@/lib/domain/document";
import { cn } from "@/lib/utils";

const SELECT =
  "h-8 w-full rounded-md border border-input bg-card px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 disabled:opacity-60";

export interface ProfileStatus {
  /** Why the profile cannot run right now, or null when it can. */
  blocker: ExtractorPolicyCode | null;
}

function Section({ title, help, children }: { title: string; help?: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-x-10 gap-y-3 border-b px-6 py-6 lg:grid-cols-[16rem_minmax(0,44rem)]">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        {help && <p className="mt-1 text-sm text-muted-foreground">{help}</p>}
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm">{label}</label>
      {children(id)}
      {hint && !error && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      {error && <p role="alert" className="mt-1 text-xs text-stop-ink">{error}</p>}
    </div>
  );
}

/** Decimal typed the Spanish way (comma) stored with a dot. */
const decimal = (value: string) => value.replace(",", ".").trim();
const numberOr = (value: string, fallback: number) => (value.trim() === "" || Number.isNaN(Number(decimal(value))) ? fallback : Number(decimal(value)));

const EMPTY_PROFILE: ExtractorProfile = {
  id: "",
  label: "",
  kind: "llm",
  enabled: true,
  dataResidency: "non_eu",
  llm: { provider: "anthropic", model: "", timeoutMs: 120_000 },
  pricing: { currency: "USD" },
};

function ProfileDialog({
  profile,
  isNew,
  takenIds,
  onSave,
  onClose,
}: {
  profile: ExtractorProfile;
  isNew: boolean;
  takenIds: string[];
  onSave: (profile: ExtractorProfile) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(profile);
  const text = es.settings.profile;
  const llm = draft.llm ?? EMPTY_PROFILE.llm!;
  const setLlm = (changes: Partial<NonNullable<ExtractorProfile["llm"]>>) => setDraft({ ...draft, llm: { ...llm, ...changes } });
  const setPricing = (changes: Partial<ExtractorProfile["pricing"]>) => setDraft({ ...draft, pricing: { ...draft.pricing, ...changes } });
  const idProblem = !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(draft.id) ? es.settings.errors.extractorId : isNew && takenIds.includes(draft.id) ? text.idTaken : undefined;
  const incomplete = Boolean(idProblem) || draft.label.trim() === "" || llm.model.trim() === "";

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{isNew ? text.addTitle : text.editTitle}</DialogTitle>
          <DialogDescription>{text.description}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={text.id} hint={text.idHint} error={draft.id ? idProblem : undefined}>
            {(id) => <Input id={id} value={draft.id} disabled={!isNew} onChange={(event) => setDraft({ ...draft, id: event.target.value.trim() })} className="h-8 font-mono" />}
          </Field>
          <Field label={text.label}>
            {(id) => <Input id={id} value={draft.label} maxLength={80} onChange={(event) => setDraft({ ...draft, label: event.target.value })} className="h-8" />}
          </Field>
          <Field label={text.provider}>
            {(id) => (
              <select id={id} value={llm.provider} onChange={(event) => setLlm({ provider: event.target.value as (typeof LLM_PROVIDERS)[number] })} className={SELECT}>
                {LLM_PROVIDERS.map((provider) => (
                  <option key={provider} value={provider}>{es.settings.provider[provider]}</option>
                ))}
              </select>
            )}
          </Field>
          <Field label={text.model} hint={text.modelHint}>
            {(id) => <Input id={id} value={llm.model} onChange={(event) => setLlm({ model: event.target.value.trim() })} className="h-8 font-mono" />}
          </Field>
          <Field label={text.baseUrl} hint={text.baseUrlHint}>
            {(id) => <Input id={id} type="url" value={llm.baseUrl ?? ""} onChange={(event) => setLlm({ baseUrl: event.target.value.trim() || undefined })} className="h-8" />}
          </Field>
          <Field label={text.apiKeyEnv} hint={text.apiKeyEnvHint}>
            {(id) => (
              <Input id={id} value={llm.apiKeyEnv ?? ""} placeholder="ANTHROPIC_API_KEY" onChange={(event) => setLlm({ apiKeyEnv: event.target.value.trim().toUpperCase() || undefined })} className="h-8 font-mono" />
            )}
          </Field>
          <Field label={text.residency} hint={text.residencyHint}>
            {(id) => (
              <select id={id} value={draft.dataResidency} onChange={(event) => setDraft({ ...draft, dataResidency: event.target.value as DataResidency })} className={SELECT}>
                {DATA_RESIDENCIES.map((residency) => (
                  <option key={residency} value={residency}>{es.dataResidency[residency]}</option>
                ))}
              </select>
            )}
          </Field>
          <Field label={text.effort}>
            {(id) => (
              <select id={id} value={llm.reasoningEffort ?? ""} onChange={(event) => setLlm({ reasoningEffort: (event.target.value || undefined) as never })} className={SELECT}>
                <option value="">{text.effortDefault}</option>
                {REASONING_EFFORTS.map((effort) => (
                  <option key={effort} value={effort}>{es.settings.effort[effort]}</option>
                ))}
              </select>
            )}
          </Field>
          <Field label={text.priceIn} hint={text.priceHint}>
            {(id) => <Input id={id} inputMode="decimal" value={draft.pricing.inputPerMillionTokens ?? ""} onChange={(event) => setPricing({ inputPerMillionTokens: decimal(event.target.value) || undefined })} className="h-8" />}
          </Field>
          <Field label={text.priceOut}>
            {(id) => <Input id={id} inputMode="decimal" value={draft.pricing.outputPerMillionTokens ?? ""} onChange={(event) => setPricing({ outputPerMillionTokens: decimal(event.target.value) || undefined })} className="h-8" />}
          </Field>
          <Field label={text.currency}>
            {(id) => (
              <select id={id} value={draft.pricing.currency} onChange={(event) => setPricing({ currency: event.target.value as "USD" | "EUR" })} className={SELECT}>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
              </select>
            )}
          </Field>
          <div className="flex items-center gap-2 self-end pb-1.5">
            <Switch id="profile-enabled" checked={draft.enabled} onCheckedChange={(enabled) => setDraft({ ...draft, enabled })} />
            <label htmlFor="profile-enabled" className="text-sm">{text.enabled}</label>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>{es.common.cancel}</Button>
          <Button type="button" disabled={incomplete} onClick={() => onSave({ ...draft, kind: "llm", llm })}>{text.apply}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Entities({ entities, canEdit }: { entities: CompanyEntity[]; canEdit: boolean }) {
  const text = es.settings.entities;
  const [name, setName] = useState("");
  const [nif, setNif] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const add = () =>
    startTransition(async () => {
      const result = await addEntityAction({ name, nif });
      if (result.ok) {
        setName("");
        setNif("");
        setError(null);
        toast.success(text.added);
      } else {
        setError(result.error);
      }
    });

  return (
    <div className="space-y-3">
      {entities.length === 0 ? (
        <p className="text-sm text-muted-foreground">{text.empty}</p>
      ) : (
        <ul className="border bg-card">
          {entities.map((entity) => (
            <li key={entity.id} className="flex items-center justify-between gap-4 border-b px-3 py-2 text-sm last:border-b-0">
              <span className={cn("min-w-0 truncate", !entity.active && "text-muted-foreground line-through")}>{entity.name}</span>
              <span className="flex items-center gap-4">
                <span className="font-mono">{entity.nif}</span>
                <span className="flex items-center gap-2">
                  <Switch
                    checked={entity.active}
                    disabled={!canEdit || pending}
                    aria-label={text.activeLabel(entity.name)}
                    onCheckedChange={(active) =>
                      startTransition(async () => {
                        const result = await setEntityActiveAction(entity.id, active);
                        if (!result.ok) toast.error(result.error);
                      })
                    }
                  />
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="flex flex-wrap items-end gap-3">
          <Field label={text.name}>{(id) => <Input id={id} value={name} onChange={(event) => setName(event.target.value)} className="h-8 w-64 bg-card" />}</Field>
          <Field label={text.nif}>{(id) => <Input id={id} value={nif} onChange={(event) => setNif(event.target.value)} className="h-8 w-36 bg-card font-mono" />}</Field>
          <Button type="button" variant="outline" disabled={pending || !name.trim() || !nif.trim()} onClick={add}>
            <PlusIcon aria-hidden />
            {text.add}
          </Button>
          {error && <p role="alert" className="basis-full text-xs text-stop-ink">{error}</p>}
        </div>
      )}
    </div>
  );
}

export function SettingsForm({
  settings,
  envProfile,
  status,
  envCap,
  entities,
  canEdit,
}: {
  settings: AppSettings;
  /** The profile defined by the server's LLM_* variables, if any. Shown but not editable here. */
  envProfile: ExtractorProfile | null;
  status: Record<string, ProfileStatus>;
  /** Residencies the server allows; null when it sets no limit. */
  envCap: DataResidency[] | null;
  entities: CompanyEntity[];
  canEdit: boolean;
}) {
  const [draft, setDraft] = useState(settings);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<{ profile: ExtractorProfile; index: number | null } | null>(null);
  const [vatText, setVatText] = useState(settings.validation.validVatRates.join(" "));
  const [tests, setTests] = useState<Record<string, { ok: boolean; message: string } | "running">>({});
  const [saving, startSave] = useTransition();
  const text = es.settings;
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings);

  const set = <K extends keyof AppSettings>(key: K, changes: Partial<AppSettings[K]>) =>
    setDraft((current) => ({ ...current, [key]: { ...(current[key] as object), ...changes } }));
  const profiles = [...draft.extractors, ...(envProfile && !draft.extractors.some((profile) => profile.id === envProfile.id) ? [envProfile] : [])];

  const save = () =>
    startSave(async () => {
      const result = await saveSettingsAction(draft);
      if (result.ok) {
        setFields({});
        toast.success(text.saved);
      } else {
        setFields(result.fields ?? {});
        toast.error(result.error);
      }
    });

  const test = async (id: string) => {
    setTests((current) => ({ ...current, [id]: "running" }));
    const result = await testExtractorAction(id);
    setTests((current) => ({
      ...current,
      [id]: result.ok ? { ok: true, message: text.test.success(result.model, result.latencyMs) } : { ok: false, message: result.error },
    }));
  };

  return (
    <fieldset disabled={!canEdit}>
      {!canEdit && <p className="border-b bg-muted px-6 py-3 text-sm">{text.readOnly}</p>}

      <Section title={text.extractors.title} help={text.extractors.help}>
        {profiles.length === 0 ? (
          <p className="text-sm text-muted-foreground">{text.extractors.empty}</p>
        ) : (
          <ul className="border bg-card">
            {profiles.map((profile) => {
              const fromEnv = envProfile?.id === profile.id && !draft.extractors.includes(profile);
              const index = draft.extractors.indexOf(profile);
              const saved = settings.extractors.some((other) => other.id === profile.id) || fromEnv;
              const blocker = status[profile.id]?.blocker ?? null;
              const result = tests[profile.id];
              return (
                <li key={profile.id} className="border-b px-3 py-2.5 last:border-b-0">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{profile.label}</p>
                      <p className="text-xs text-muted-foreground">
                        {profile.llm?.model !== profile.label && <span className="mr-3 font-mono">{profile.llm?.model ?? profile.kind}</span>}
                        <span>{es.dataResidency[profile.dataResidency]}</span>
                        {fromEnv && <span className="ml-3">{text.extractors.fromServer}</span>}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="mr-1 inline-flex items-center gap-2 text-xs">
                        <Lamp tone={blocker ? "stop" : saved ? "go" : "idle"} hollow={!saved} />
                        {!saved ? text.extractors.unsaved : blocker ? es.extractorBlocker[blocker] : text.extractors.available}
                      </span>
                      <Button type="button" variant="outline" size="sm" disabled={!saved || result === "running"} onClick={() => test(profile.id)}>
                        {result === "running" ? text.test.running : text.test.run}
                      </Button>
                      {!fromEnv && (
                        <>
                          <Button type="button" variant="ghost" size="sm" onClick={() => setEditing({ profile, index })}>{es.common.edit}</Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setDraft((current) => ({ ...current, extractors: current.extractors.filter((_, position) => position !== index) }))}
                          >
                            {es.common.remove}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                  {result && result !== "running" && (
                    <p role="status" className={cn("mt-1.5 text-xs", result.ok ? "text-go-ink" : "text-stop-ink")}>{result.message}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {canEdit && (
          <Button type="button" variant="outline" onClick={() => setEditing({ profile: EMPTY_PROFILE, index: null })}>
            <PlusIcon aria-hidden />
            {text.extractors.add}
          </Button>
        )}
        <Field label={text.extractors.default} error={fields["extraction.defaultExtractor"]}>
          {(id) => (
            <select id={id} value={draft.extraction.defaultExtractor ?? ""} onChange={(event) => set("extraction", { defaultExtractor: event.target.value || null })} className={cn(SELECT, "max-w-sm")}>
              <option value="">{envProfile ? text.extractors.defaultFromServer(envProfile.label) : es.common.none}</option>
              {draft.extractors.map((profile) => (
                <option key={profile.id} value={profile.id}>{profile.label}</option>
              ))}
            </select>
          )}
        </Field>
        <div>
          <label className="flex items-center gap-2 text-sm">
            <Switch
              checked={draft.extraction.consensusEnabled}
              onCheckedChange={(consensusEnabled) => set("extraction", { consensusEnabled })}
            />
            {text.extractors.consensus}
          </label>
          <p className="mt-1 max-w-prose text-xs text-muted-foreground">{text.extractors.consensusHint}</p>
        </div>
        {draft.extraction.consensusEnabled && (
          <Field label={text.extractors.secondary} error={fields["extraction.secondaryExtractor"]}>
            {(id) => (
              <select id={id} value={draft.extraction.secondaryExtractor ?? ""} onChange={(event) => set("extraction", { secondaryExtractor: event.target.value || null })} className={cn(SELECT, "max-w-sm")}>
                <option value="">{text.extractors.secondaryNone}</option>
                {/* Any extractor but the one already used as the first. */}
                {profiles
                  .filter((profile) => profile.id !== (draft.extraction.defaultExtractor ?? envProfile?.id))
                  .map((profile) => (
                    <option key={profile.id} value={profile.id}>{profile.label}</option>
                  ))}
              </select>
            )}
          </Field>
        )}
      </Section>

      <Section title={text.residency.title} help={text.residency.help}>
        <div className="space-y-2">
          {DATA_RESIDENCIES.map((residency) => {
            const allowed = draft.extraction.allowedDataResidency.includes(residency);
            const capped = envCap !== null && !envCap.includes(residency);
            return (
              <label key={residency} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={allowed && !capped}
                  disabled={capped}
                  onChange={(event) =>
                    set("extraction", {
                      allowedDataResidency: DATA_RESIDENCIES.filter((other) =>
                        other === residency ? event.target.checked : draft.extraction.allowedDataResidency.includes(other),
                      ),
                    })
                  }
                />
                {es.dataResidency[residency]}
                {capped && <span className="text-xs text-muted-foreground">{text.residency.blockedByServer}</span>}
              </label>
            );
          })}
          {fields["extraction.allowedDataResidency"] && <p role="alert" className="text-xs text-stop-ink">{fields["extraction.allowedDataResidency"]}</p>}
        </div>
      </Section>

      <Section title={text.preprocess.title} help={text.preprocess.help}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={text.preprocess.renderDpi} hint={text.preprocess.renderDpiHint} error={fields["preprocess.renderDpi"]}>
            {(id) => <Input id={id} type="number" min={150} max={400} step={10} value={draft.preprocess.renderDpi} onChange={(event) => set("preprocess", { renderDpi: numberOr(event.target.value, draft.preprocess.renderDpi) })} className="h-8 w-28 bg-card" />}
          </Field>
          <Field label={text.preprocess.legibility} hint={text.preprocess.legibilityHint} error={fields["preprocess.legibilityThreshold"]}>
            {(id) => <Input id={id} type="number" min={0} max={1} step={0.05} value={draft.preprocess.legibilityThreshold} onChange={(event) => set("preprocess", { legibilityThreshold: numberOr(event.target.value, draft.preprocess.legibilityThreshold) })} className="h-8 w-28 bg-card" />}
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={draft.preprocess.splitMultipleDocuments} onCheckedChange={(splitMultipleDocuments) => set("preprocess", { splitMultipleDocuments })} />
          {text.preprocess.split}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={draft.preprocess.fixRotation} onCheckedChange={(fixRotation) => set("preprocess", { fixRotation })} />
          {text.preprocess.fixRotation}
        </label>
        <div>
          <label className="flex items-center gap-2 text-sm">
            <Switch
              checked={draft.preprocess.wordReader !== "none"}
              onCheckedChange={(on) => set("preprocess", { wordReader: on ? "tesseract" : "none" })}
            />
            {text.preprocess.wordReader}
          </label>
          <p className="mt-1 max-w-prose text-xs text-muted-foreground">{text.preprocess.wordReaderHint}</p>
        </div>
        <Field label={text.preprocess.analyzer} hint={text.preprocess.analyzerHint}>
          {(id) => (
            <select id={id} value={draft.preprocess.analyzer ?? ""} onChange={(event) => set("preprocess", { analyzer: event.target.value || null })} className={cn(SELECT, "max-w-sm")}>
              <option value="">{text.preprocess.analyzerSame}</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>{profile.label}</option>
              ))}
            </select>
          )}
        </Field>
      </Section>

      <Section title={text.confidence.title} help={text.confidence.help}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={text.confidence.high} error={fields["confidence.high"]}>
            {(id) => <Input id={id} type="number" min={0} max={1} step={0.05} value={draft.confidence.high} onChange={(event) => set("confidence", { high: numberOr(event.target.value, draft.confidence.high) })} className="h-8 w-28 bg-card" />}
          </Field>
          <Field label={text.confidence.medium} error={fields["confidence.medium"]}>
            {(id) => <Input id={id} type="number" min={0} max={1} step={0.05} value={draft.confidence.medium} onChange={(event) => set("confidence", { medium: numberOr(event.target.value, draft.confidence.medium) })} className="h-8 w-28 bg-card" />}
          </Field>
        </div>
      </Section>

      <Section title={text.validation.title} help={text.validation.help}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={text.validation.amountTolerance} hint={text.validation.amountToleranceHint} error={fields["validation.amountTolerance"]}>
            {(id) => <Input id={id} inputMode="decimal" value={draft.validation.amountTolerance.replace(".", ",")} onChange={(event) => set("validation", { amountTolerance: decimal(event.target.value) })} className="h-8 w-28 bg-card" />}
          </Field>
          <Field label={text.validation.maxAge} error={fields["validation.maxDocumentAgeYears"]}>
            {(id) => <Input id={id} type="number" min={1} max={50} value={draft.validation.maxDocumentAgeYears} onChange={(event) => set("validation", { maxDocumentAgeYears: numberOr(event.target.value, draft.validation.maxDocumentAgeYears) })} className="h-8 w-28 bg-card" />}
          </Field>
        </div>
        <Field label={text.validation.vatRates} hint={text.validation.vatRatesHint} error={fields["validation.validVatRates"]}>
          {(id) => (
            <Input
              id={id}
              value={vatText}
              onChange={(event) => {
                setVatText(event.target.value);
                const rates = event.target.value.split(/[;\s]+/).map((part) => Number(decimal(part))).filter((rate) => Number.isFinite(rate) && rate >= 0);
                set("validation", { validVatRates: [...new Set(rates)] });
              }}
              className="h-8 max-w-xs bg-card"
            />
          )}
        </Field>
      </Section>

      <Section title={text.patterns.title} help={text.patterns.help}>
        <Field label={text.patterns.orderNumber} error={fields["patterns.orderNumber"]}>
          {(id) => <Input id={id} value={draft.patterns.orderNumber} onChange={(event) => set("patterns", { orderNumber: event.target.value })} className="h-8 max-w-sm bg-card font-mono" />}
        </Field>
        <Field label={text.patterns.obra} error={fields["patterns.obra"]}>
          {(id) => <Input id={id} value={draft.patterns.obra} onChange={(event) => set("patterns", { obra: event.target.value })} className="h-8 max-w-sm bg-card font-mono" />}
        </Field>
      </Section>

      <Section title={text.gold.title} help={text.gold.help}>
        <Field label={text.gold.testFrom} error={fields["gold.testSplitFrom"]}>
          {(id) => <Input id={id} type="date" value={draft.gold.testSplitFrom ?? ""} onChange={(event) => set("gold", { testSplitFrom: event.target.value || null })} className="h-8 w-40 bg-card" />}
        </Field>
      </Section>

      <Section title={text.entities.title} help={text.entities.help}>
        <Entities entities={entities} canEdit={canEdit} />
      </Section>

      {canEdit && (
        <div className="sticky bottom-0 z-10 flex items-center gap-3 border-t bg-background/95 px-6 py-3 backdrop-blur">
          <Button type="button" onClick={save} disabled={!dirty || saving}>{saving ? es.common.saving : es.common.save}</Button>
          {dirty && !saving && (
            <Button type="button" variant="ghost" onClick={() => { setDraft(settings); setFields({}); setVatText(settings.validation.validVatRates.join(" ")); }}>
              {text.discard}
            </Button>
          )}
          {dirty && <span className="text-sm text-muted-foreground">{text.unsaved}</span>}
        </div>
      )}

      {editing && (
        <ProfileDialog
          profile={editing.profile}
          isNew={editing.index === null}
          takenIds={profiles.map((profile) => profile.id)}
          onClose={() => setEditing(null)}
          onSave={(profile) => {
            setDraft((current) => ({
              ...current,
              extractors: editing.index === null ? [...current.extractors, profile] : current.extractors.map((other, position) => (position === editing.index ? profile : other)),
            }));
            setEditing(null);
          }}
        />
      )}
    </fieldset>
  );
}
