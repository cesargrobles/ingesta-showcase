"use client";

import { useTransition } from "react";
import { PencilIcon } from "lucide-react";
import { toast } from "sonner";
import { Lamp, confidenceTone } from "@/components/documents/status-lamp";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { es } from "@/i18n/es";
import { ALBARAN_SUBTYPES, GOLD_SPLITS, type GoldSplit } from "@/lib/domain/document";
import type { ValidationIssue } from "@/lib/extraction/issues";
import { READABILITY_STATUSES, TRANSPORT_FIELDS, type AlbaranHeaderField } from "@/lib/extraction/schema/albaran";
import type { EvidencedField } from "@/lib/extraction/schema/fields";
import { formatConfidence, formatDateTime } from "@/lib/format";
import { setGold } from "@/lib/review/actions";
import type { CorrectionEntry, ReviewDocument, ReviewExtraction } from "@/lib/review/queries";
import { HEADER_FIELD_KIND, LINE_CELLS, TRANSPORT_FIELD_KIND, linePath, type FieldKind } from "@/lib/review/reviewed";
import { cn } from "@/lib/utils";
import { alternativeAt, displayValue, fieldId, focusPath, issueMessage, issuesAt, kindOfPath, labelOfPath } from "./fields";
import { LinesTable, lineNeedsCheck } from "./lines-table";
import { useReviewForm, ValueInput, ValueSelect } from "./value-input";

const SEVERITY_TEXT = { error: "text-stop-ink", warning: "text-caution-ink", info: "text-muted-foreground" } as const;
const SEVERITY_TONE = { error: "stop", warning: "caution", info: "idle" } as const;

const SUBTYPE_OPTIONS = ALBARAN_SUBTYPES.map((subtype) => ({ value: subtype, label: es.albaranSubtype[subtype].label }));
const READABILITY_OPTIONS = READABILITY_STATUSES.map((status) => ({ value: status, label: es.readability[status] }));

const SUPPLIER: AlbaranHeaderField[] = ["supplierName", "supplierTaxId"];
const CUSTOMER: AlbaranHeaderField[] = ["customerName", "customerTaxId"];
const REFERENCES: AlbaranHeaderField[] = ["albaranNumber", "issueDate", "deliveryDate", "orderNumber", "requester", "obra", "deliveryLocation"];
const AMOUNTS: AlbaranHeaderField[] = ["netAmount", "totalAmount"];

function IssueLines({ issues, className }: { issues: readonly ValidationIssue[]; className?: string }) {
  if (issues.length === 0) return null;
  return (
    <ul className={className}>
      {issues.map((issue, index) => (
        <li key={`${issue.code}-${index}`} className={cn("text-xs", SEVERITY_TEXT[issue.severity])}>
          {issueMessage(issue)}
        </li>
      ))}
    </ul>
  );
}

/** What the second extractor read here, with a button to take its reading. */
function Alternative({ path }: { path: string }) {
  const { consensus, edited, editable, commit } = useReviewForm();
  const alternative = alternativeAt(consensus, edited, path);
  if (!alternative) return null;
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 px-1.5 text-xs text-caution-ink">
      <span>{alternative.text}</span>
      {editable && alternative.usable && (
        <button
          type="button"
          className="font-medium underline underline-offset-2 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => commit({ op: "set", path, value: alternative.value })}
        >
          {es.review.form.useAlternative}
        </button>
      )}
    </p>
  );
}

function Section({ id, title, aside, children }: { id: string; title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`${id}-titulo`}>
      <div className="flex min-h-8 items-center justify-between gap-2 border-b bg-muted/60 px-3">
        <h3 id={`${id}-titulo`} className="text-xs font-semibold">
          <span id={id} tabIndex={-1} className="outline-none">
            {title}
          </span>
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** One labelled row: a mark for how sure the value is, the label, and the control. */
function Row({
  path,
  label,
  htmlFor,
  mark,
  children,
}: {
  path?: string;
  label: string;
  htmlFor?: string;
  mark?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { activePath } = useReviewForm();
  return (
    <div className={cn("grid grid-cols-[0.75rem_9.5rem_minmax(0,1fr)] items-start gap-x-2 border-b px-3 py-0.5", path && activePath === path && "bg-run-soft")}>
      <span className="flex h-7 items-center justify-center">{mark}</span>
      <label htmlFor={htmlFor} className="flex min-h-7 items-center text-sm text-muted-foreground">
        {label}
      </label>
      <div className="min-w-0 pb-0.5">{children}</div>
    </div>
  );
}

/** The mark of a value: a pencil when a person wrote it, otherwise a lamp for the extractor's confidence. */
function Mark({ edited, confidence }: { edited: boolean; confidence: number | null }) {
  const { thresholds } = useReviewForm();
  if (edited) {
    return (
      <span title={es.review.form.edited}>
        <PencilIcon aria-hidden className="size-3" />
        <span className="sr-only">{es.review.form.edited}</span>
      </span>
    );
  }
  if (confidence === null) return null;
  const text = es.review.form.confidence(formatConfidence(confidence));
  return (
    <span title={text}>
      <Lamp tone={confidenceTone(confidence, thresholds)} className="size-2" />
      <span className="sr-only">{text}</span>
    </span>
  );
}

function FieldRow({ path, label, kind, field }: { path: string; label: string; kind: FieldKind; field: EvidencedField<unknown> }) {
  const { state, edited } = useReviewForm();
  const id = fieldId(path);
  const issues = issuesAt(state.issues, path);
  return (
    <Row path={path} label={label} htmlFor={id} mark={<Mark edited={edited.has(path)} confidence={field.confidence} />}>
      <ValueInput id={id} path={path} kind={kind} value={field.value} describedBy={issues.length > 0 ? `${id}-avisos` : undefined} />
      <div id={`${id}-avisos`}>
        <IssueLines issues={issues} className="px-1.5" />
      </div>
      <Alternative path={path} />
    </Row>
  );
}

/** Adds the document to the gold set and chooses its split. Works in any status. */
function GoldRow({ document, suggestedSplit }: { document: ReviewDocument; suggestedSplit: GoldSplit | null }) {
  const [pending, startTransition] = useTransition();
  const t = es.review.gold;
  const save = (goldSet: boolean, split: GoldSplit | null) =>
    startTransition(async () => {
      const result = await setGold({ documentId: document.id, goldSet, split });
      if (result.ok) toast.success(t.saved);
      else toast.error(result.error);
    });

  return (
    <Row label={t.label} htmlFor="gold-set">
      <div className="flex min-h-7 flex-wrap items-center gap-3" title={t.hint}>
        <Switch
          id="gold-set"
          size="sm"
          checked={document.goldSet}
          disabled={pending}
          onCheckedChange={(checked) => save(checked, checked ? (document.goldSplit ?? suggestedSplit) : null)}
        />
        {document.goldSet && (
          <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
            {t.split}
            <select
              value={document.goldSplit ?? ""}
              disabled={pending}
              onChange={(event) => save(true, (event.target.value || null) as GoldSplit | null)}
              className="h-7 rounded-sm border border-input bg-card px-1 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
            >
              <option value="">{t.unassigned}</option>
              {GOLD_SPLITS.map((split) => (
                <option key={split} value={split}>
                  {es.goldSplit[split]}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </Row>
  );
}

function historyText(entry: CorrectionEntry, label: string): string {
  const t = es.review.history;
  if (entry.operation === "add_row") return t.lineAdded;
  if (entry.operation === "remove_row") {
    const description = (entry.previousValue as { description?: string | null } | null)?.description;
    return description ? `${t.lineRemoved}: ${description}` : t.lineRemoved;
  }
  if (entry.fieldPath === "transport") return entry.newValue ? t.transportAdded : t.transportRemoved;
  const kind = kindOfPath(entry.fieldPath);
  return `${label}: ${t.change(displayValue(kind, entry.previousValue) || t.empty, displayValue(kind, entry.newValue) || t.empty)}`;
}

/** The list of issues, each a shortcut to its field. */
export function ValidationPanel() {
  const { state } = useReviewForm();
  const t = es.review.validation;
  const order = { error: 0, warning: 1, info: 2 } as const;
  const issues = [...state.issues].sort((a, b) => order[a.severity] - order[b.severity]);
  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.filter((issue) => issue.severity === "warning").length;

  return (
    <section aria-labelledby="validaciones-titulo" className="border-b">
      <div className="flex min-h-8 items-center gap-3 px-3">
        <h3 id="validaciones-titulo" className="text-xs font-semibold">
          {t.title}
        </h3>
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {issues.length === 0 ? t.none : [errors > 0 ? t.errors(errors) : null, warnings > 0 ? t.warnings(warnings) : null].filter(Boolean).join(", ")}
        </p>
      </div>
      {issues.length > 0 && (
        <ul className="max-h-36 overflow-y-auto pb-1">
          {issues.map((issue, index) => (
            <li key={`${issue.code}-${issue.path}-${index}`}>
              <button
                type="button"
                onClick={() => focusPath(issue.path)}
                className="grid w-full grid-cols-[0.75rem_minmax(0,1fr)] items-baseline gap-x-2 px-3 py-0.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
              >
                <Lamp tone={SEVERITY_TONE[issue.severity]} hollow={issue.severity === "info"} className="size-2 translate-y-[-1px]" />
                <span>
                  <span className="font-medium">{labelOfPath(issue.path, state.reviewed)}. </span>
                  <span className={SEVERITY_TEXT[issue.severity]}>{issueMessage(issue)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The extracted data as an editable form, in sections. */
export function ReviewForm({
  document,
  extraction,
  corrections,
  suggestedSplit,
  canCompare,
  onCompare,
}: {
  document: ReviewDocument;
  extraction: ReviewExtraction;
  corrections: CorrectionEntry[];
  suggestedSplit: GoldSplit | null;
  canCompare: boolean;
  onCompare: () => void;
}) {
  const { state, edited, editable, thresholds, onlyToCheck, commit, consensus } = useReviewForm();
  const { reviewed, issues } = state;
  const t = es.review.form;

  // Lines only the second extractor read, until the reviewer adds them.
  const extraLines = consensus ? consensus.extraLines.filter((extra) => !reviewed.lines.some((line) => line.key === extra.key)) : [];
  const addExtraLine = ({ key, line }: (typeof extraLines)[number]) => {
    if (!commit({ op: "add_line", key, afterKey: null })) return;
    for (const cell of LINE_CELLS) {
      if (line[cell] !== null) commit({ op: "set", path: linePath(key, cell), value: line[cell] });
    }
  };

  const needsCheck = (path: string, confidence: number | null) =>
    issuesAt(issues, path).length > 0 || (!edited.has(path) && confidence !== null && confidence < thresholds.high);
  const shown = (path: string, confidence: number | null) => !onlyToCheck || needsCheck(path, confidence);

  const headerRows = (fields: AlbaranHeaderField[]) =>
    fields
      .filter((name) => shown(name, reviewed[name].confidence))
      .map((name) => <FieldRow key={name} path={name} label={es.headerField[name]} kind={HEADER_FIELD_KIND[name]} field={reviewed[name]} />);

  const supplier = headerRows(SUPPLIER);
  const customer = headerRows(CUSTOMER);
  const references = headerRows(REFERENCES);
  const amounts = headerRows(AMOUNTS);

  const documentIssues = issues.filter((issue) => issue.path === "documentCount" || issue.path === "");
  const readabilityIssues = issues.filter((issue) => issue.path.startsWith("readability"));
  const showSubtype = shown("subtype", reviewed.subtype.confidence);
  const showReadability = !onlyToCheck || readabilityIssues.length > 0;
  const showDocument = !onlyToCheck || showSubtype || showReadability || documentIssues.length > 0;

  const lineIssues = issuesAt(issues, "lines");
  const showLines =
    !onlyToCheck || lineIssues.length > 0 || extraLines.length > 0 || reviewed.lines.some((line) => lineNeedsCheck(line, issues, edited, thresholds.high));

  const transport = reviewed.transport;
  const transportIssues = issuesAt(issues, "transport");
  const transportRows = transport
    ? TRANSPORT_FIELDS.filter((name) => shown(`transport.${name}`, transport[name].confidence)).map((name) => (
        <FieldRow key={name} path={`transport.${name}`} label={es.transportField[name]} kind={TRANSPORT_FIELD_KIND[name]} field={transport[name]} />
      ))
    : [];
  const showTransport = onlyToCheck ? transportRows.length > 0 || transportIssues.length > 0 : transport !== null || editable || transportIssues.length > 0;

  const notes = [
    reviewed.reviewerNotes,
    reviewed.subtype.reason ? `${t.subtypeReason}: ${reviewed.subtype.reason}` : null,
    reviewed.readability.reason ? `${t.readabilityReason}: ${reviewed.readability.reason}` : null,
  ].filter((note): note is string => Boolean(note));

  const nothingToCheck =
    onlyToCheck && !showDocument && supplier.length + customer.length + references.length + amounts.length === 0 && !showLines && !showTransport;

  return (
    <div>
      {nothingToCheck && <p className="border-b px-3 py-3 text-sm text-muted-foreground">{t.nothingToCheck}</p>}

      {showDocument && (
        <Section id="seccion-documento" title={t.sections.document}>
          <IssueLines issues={documentIssues} className="border-b px-3 py-1.5" />
          {showSubtype && (
            <Row path="subtype" label={t.subtype} htmlFor={fieldId("subtype")} mark={<Mark edited={edited.has("subtype")} confidence={reviewed.subtype.confidence} />}>
              <ValueSelect id={fieldId("subtype")} path="subtype" value={reviewed.subtype.value} options={SUBTYPE_OPTIONS} emptyLabel={t.subtypeUnknown} />
              <IssueLines issues={issuesAt(issues, "subtype")} className="px-1.5" />
              <Alternative path="subtype" />
            </Row>
          )}
          {showReadability && (
            <Row
              path="readability.status"
              label={t.readability}
              htmlFor={fieldId("readability.status")}
              mark={<Mark edited={edited.has("readability.status")} confidence={null} />}
            >
              <ValueSelect id={fieldId("readability.status")} path="readability.status" value={reviewed.readability.status} options={READABILITY_OPTIONS} />
              <IssueLines issues={readabilityIssues} className="px-1.5" />
              <Alternative path="readability.status" />
            </Row>
          )}
          {!onlyToCheck && (
            <>
              <Row label={t.extraction}>
                <div className="flex min-h-7 flex-wrap items-center gap-x-3 px-1.5 text-sm">
                  <span>{t.extractionInfo(extraction.version, extraction.label, formatDateTime(extraction.createdAt))}</span>
                  {canCompare && (
                    <Button type="button" variant="link" size="xs" className="h-auto p-0" onClick={onCompare}>
                      {es.review.actions.compare}
                    </Button>
                  )}
                </div>
              </Row>
              {consensus && (
                <Row label={t.consensus}>
                  <p className="flex min-h-7 items-center px-1.5 text-sm">
                    {t.consensusInfo(consensus.primaryLabel, consensus.secondaryLabel, consensus.agreed, consensus.compared)}
                  </p>
                </Row>
              )}
              <GoldRow document={document} suggestedSplit={suggestedSplit} />
            </>
          )}
        </Section>
      )}

      {supplier.length > 0 && (
        <Section id="seccion-proveedor" title={t.sections.supplier}>
          {supplier}
        </Section>
      )}
      {customer.length > 0 && (
        <Section id="seccion-cliente" title={t.sections.customer}>
          {customer}
        </Section>
      )}
      {references.length > 0 && (
        <Section id="seccion-referencias" title={t.sections.references}>
          {references}
        </Section>
      )}
      {(amounts.length > 0 || !onlyToCheck) && (
        <Section id="seccion-importes" title={t.sections.amounts}>
          {!onlyToCheck && (
            <Row path="currency" label={t.currency} htmlFor={fieldId("currency")} mark={<Mark edited={edited.has("currency")} confidence={null} />}>
              <ValueInput id={fieldId("currency")} path="currency" kind="currency" value={reviewed.currency} className="w-28 font-mono uppercase placeholder:normal-case" />
              <IssueLines issues={issuesAt(issues, "currency")} className="px-1.5" />
              <Alternative path="currency" />
            </Row>
          )}
          {amounts}
        </Section>
      )}

      {showLines && (
        <Section id="seccion-lines" title={`${t.sections.lines} (${reviewed.lines.length})`}>
          <IssueLines issues={lineIssues} className="border-b px-3 py-1.5" />
          <LinesTable />
          {extraLines.length > 0 && consensus && (
            <div className="border-b px-3 py-2">
              <p className="text-xs font-medium text-caution-ink">{es.review.lines.extraTitle(consensus.secondaryLabel)}</p>
              <ul className="mt-1 space-y-1">
                {extraLines.map((extra) => (
                  <li key={extra.key} className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate">
                      {[extra.line.supplierArticleCode, extra.line.description ?? es.review.lines.extraNoDescription, displayValue("decimal", extra.line.quantity)]
                        .filter(Boolean)
                        .join(", ")}
                    </span>
                    {editable && (
                      <Button type="button" variant="outline" size="xs" onClick={() => addExtraLine(extra)}>
                        {es.review.lines.extraAdd}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Section>
      )}

      {showTransport && (
        <Section
          id="seccion-transport"
          title={t.sections.transport}
          aside={
            editable &&
            !onlyToCheck && (
              <Button type="button" variant="ghost" size="xs" onClick={() => commit({ op: "set_transport", present: transport === null })}>
                {transport === null ? es.review.transport.add : es.review.transport.remove}
              </Button>
            )
          }
        >
          <IssueLines issues={transportIssues} className="border-b px-3 py-1.5" />
          {transportRows}
        </Section>
      )}

      {notes.length > 0 && (
        <Section id="seccion-notas" title={t.sections.notes}>
          <ul className="space-y-1 border-b px-3 py-2 text-sm">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </Section>
      )}

      {!onlyToCheck && (
        <details className="group border-b">
          <summary className="flex min-h-8 cursor-pointer items-center gap-2 bg-muted/60 px-3 text-xs font-semibold">
            {t.sections.history} ({corrections.length})
          </summary>
          {corrections.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">{es.review.history.none}</p>
          ) : (
            <ol className="max-h-64 overflow-y-auto">
              {corrections.map((entry) => (
                <li key={entry.id} className="border-t px-3 py-1.5 text-sm">
                  <p>{historyText(entry, labelOfPath(entry.fieldPath, reviewed))}</p>
                  <p className="text-xs text-muted-foreground">{es.review.history.entry(entry.by ?? es.review.history.unknownAuthor, formatDateTime(entry.at))}</p>
                </li>
              ))}
            </ol>
          )}
        </details>
      )}
    </div>
  );
}
