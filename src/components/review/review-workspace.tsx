"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeftIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, ListIcon } from "lucide-react";
import { toast } from "sonner";
import { RetryButton } from "@/components/documents/retry-button";
import { ExportDialog } from "@/components/export/export-dialog";
import { Lamp, StatusLamp } from "@/components/documents/status-lamp";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { es } from "@/i18n/es";
import { STATUS_TONE } from "@/lib/documents/status-groups";
import type { DocumentStatus } from "@/lib/domain/document";
import { ALBARAN_HEADER_FIELDS, TRANSPORT_FIELDS, type AlbaranHeaderField } from "@/lib/extraction/schema/albaran";
import { formatDateTime } from "@/lib/format";
import type { DocumentErrorCode } from "@/lib/pipeline/errors";
import { reopenDocument, validateDocument } from "@/lib/review/actions";
import type { QueueItem, ReviewExtraction, ReviewView } from "@/lib/review/queries";
import { linePath, type ReviewedAlbaran, type TransportField } from "@/lib/review/reviewed";
import type { ReviewState } from "@/lib/review/state";
import { cn } from "@/lib/utils";
import { alternativeAt, focusPath, issueMessage, labelOfPath, parseLinePath } from "./fields";
import { PageViewer, type PageRegion } from "./page-viewer";
import { ChangeTypeDialog, CompareDialog, ForceExtractDialog, OverrideDialog, ReextractDialog } from "./review-dialogs";
import { ReviewForm, ValidationPanel } from "./review-form";
import { useReviewState, type SaveStatus } from "./use-review-state";
import { useStoredPreference } from "./use-stored-preference";
import { ReviewFormContext, type ReviewFormContextValue } from "./value-input";

const EDITABLE: readonly DocumentStatus[] = ["extracted", "in_review"];
const WORKING: readonly DocumentStatus[] = ["uploaded", "preprocessing", "queued", "extracting"];
const REEXTRACTABLE: readonly DocumentStatus[] = ["extracted", "in_review", "validated"];
const TYPE_CHANGEABLE: readonly DocumentStatus[] = ["extracted", "in_review", "failed", "illegible"];

type DialogName = "reextract" | "type" | "force" | "compare" | "export" | null;

const documentHref = (id: string) => `/carga/revision/${id}`;

// ---------------------------------------------------------------------------
// Layout pieces
// ---------------------------------------------------------------------------

/** Two panes side by side with a divider the reviewer can drag (or move with the arrow keys). */
function SplitPanes({ left, right }: { left: React.ReactNode; right: React.ReactNode }) {
  const [share, setShare] = useStoredPreference("ingesta.revision.division", 42);
  const [dragging, setDragging] = useState<number | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const clamp = (value: number) => Math.min(70, Math.max(25, Math.round(value)));
  const shown = dragging ?? share;

  const shareAt = (clientX: number) => {
    const box = container.current?.getBoundingClientRect();
    return box && box.width > 0 ? clamp(((clientX - box.left) / box.width) * 100) : shown;
  };

  return (
    <div ref={container} className="flex min-h-0 min-w-0 flex-1">
      <div style={{ width: `${shown}%` }} className="flex min-h-0 min-w-0 shrink-0 flex-col">
        {left}
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={es.review.resize}
        aria-valuenow={shown}
        aria-valuemin={25}
        aria-valuemax={70}
        tabIndex={0}
        className={cn(
          "w-1.5 shrink-0 cursor-col-resize touch-none border-x bg-muted outline-none hover:bg-run/30 focus-visible:bg-run/40",
          dragging !== null && "bg-run/40",
        )}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragging(shareAt(event.clientX));
        }}
        onPointerMove={(event) => {
          if (dragging !== null) setDragging(shareAt(event.clientX));
        }}
        onPointerUp={() => {
          if (dragging !== null) setShare(dragging);
          setDragging(null);
        }}
        onPointerCancel={() => setDragging(null)}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") setShare(clamp(share - 2));
          if (event.key === "ArrowRight") setShare(clamp(share + 2));
        }}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-card">{right}</div>
    </div>
  );
}

/** The documents of the batch, to move from one to the next without going back to the list. */
function QueueRail({ queue, currentId }: { queue: QueueItem[]; currentId: string }) {
  return (
    <nav aria-label={es.review.queue.label} className="flex w-48 shrink-0 flex-col border-r bg-sidebar">
      <p className="flex h-10 shrink-0 items-center border-b px-3 text-xs font-semibold">{es.review.queue.label}</p>
      <ol className="min-h-0 flex-1 overflow-y-auto">
        {queue.map((item) => {
          const current = item.id === currentId;
          const tone = STATUS_TONE[item.status];
          return (
            <li key={item.id}>
              <Link
                href={documentHref(item.id)}
                aria-current={current ? "page" : undefined}
                title={item.filename}
                className={cn(
                  "grid grid-cols-[0.75rem_minmax(0,1fr)] gap-x-2 border-b px-3 py-1.5 text-sm outline-none focus-visible:bg-sidebar-accent",
                  current ? "bg-sidebar-accent font-medium" : "hover:bg-sidebar-accent/60",
                )}
              >
                <Lamp
                  tone={tone}
                  hollow={item.status === "illegible" || item.status === "uploaded"}
                  working={tone === "run"}
                  className="mt-1.5 size-2"
                />
                <span className="min-w-0">
                  <span className="block truncate">{item.supplierName ?? item.filename}</span>
                  <span className="block truncate text-xs font-normal text-muted-foreground">
                    {item.documentNumber ?? (item.pageRange ? es.documents.pagesOfFile(item.pageRange.start, item.pageRange.end) : null)}
                    {item.documentNumber || item.pageRange ? ", " : ""}
                    {es.status[item.status].toLowerCase()}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Where a value was read
// ---------------------------------------------------------------------------

interface Source {
  label: string;
  evidence: string | null;
  page: number | null;
}

function sourceOf(path: string | null, reviewed: ReviewedAlbaran): Source | null {
  if (!path) return null;
  const label = labelOfPath(path, reviewed);
  if ((ALBARAN_HEADER_FIELDS as readonly string[]).includes(path)) {
    const field = reviewed[path as AlbaranHeaderField];
    return { label, evidence: field.evidence, page: field.page };
  }
  if (path.startsWith("transport.") && reviewed.transport) {
    const name = path.slice("transport.".length) as TransportField;
    if (!TRANSPORT_FIELDS.includes(name)) return null;
    const field = reviewed.transport[name];
    return { label, evidence: field.evidence, page: field.page };
  }
  if (path === "subtype") return { label, evidence: reviewed.subtype.reason, page: null };
  const line = parseLinePath(path);
  if (line) {
    const found = reviewed.lines.find((candidate) => candidate.key === line.key);
    // The source of any cell is the whole row as written.
    return found ? { label: es.review.source.lineLabel(found.lineNumber), evidence: found.evidence, page: found.page } : null;
  }
  return null;
}

/** The path under which a field's place on the page is kept: a line for any of its cells. */
function regionPathOf(path: string | null): string | null {
  if (!path) return null;
  const line = parseLinePath(path);
  return line ? linePath(line.key) : path;
}

function SourceStrip({
  source,
  byPerson,
  notLocated,
  alternative,
}: {
  source: Source | null;
  byPerson: boolean;
  notLocated: boolean;
  /** What the second extractor read for the selected value, and how to take it. */
  alternative: { text: string; onUse: (() => void) | null } | null;
}) {
  const t = es.review.source;
  return (
    <div className="min-h-[4.25rem] shrink-0 border-t bg-card px-3 py-2" aria-live="polite">
      {source ? (
        <>
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{source.label}</span>
            {source.page !== null && <span className="ml-2">{t.page(source.page)}</span>}
            {byPerson && <span className="ml-2">{t.byPerson}</span>}
            {notLocated && <span className="ml-2">{t.notLocated}</span>}
          </p>
          <p className={cn("mt-0.5 line-clamp-2 text-sm", source.evidence ? "font-mono" : "text-muted-foreground")} title={source.evidence ?? undefined}>
            {source.evidence ?? t.none}
          </p>
          {alternative && (
            <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs text-caution-ink">
              <span>{alternative.text}</span>
              {alternative.onUse && (
                <button
                  type="button"
                  className="font-medium underline underline-offset-2 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={alternative.onUse}
                >
                  {es.review.form.useAlternative}
                </button>
              )}
            </p>
          )}
        </>
      ) : (
        <>
          <p className="text-xs font-medium">{t.label}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{t.hint}</p>
        </>
      )}
    </div>
  );
}

const SAVE_TONE: Record<SaveStatus, "go" | "run"> = { saved: "go", saving: "run" };

// ---------------------------------------------------------------------------
// A document with extracted data: the document on one side, the form on the other
// ---------------------------------------------------------------------------

function ReviewSession({
  view,
  extraction,
  editable,
  nextId,
  compareOpen,
  onCompareOpenChange,
}: {
  view: ReviewView;
  extraction: ReviewExtraction;
  editable: boolean;
  /** The next document of the batch that still needs review, if any. */
  nextId: string | null;
  compareOpen: boolean;
  onCompareOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { document, pages } = view;
  const t = es.review;

  const serverState = useMemo<ReviewState>(
    () => ({
      revision: extraction.revision,
      reviewed: extraction.reviewed,
      issues: extraction.issues,
      edited: extraction.edited,
      removedLines: extraction.removedLines,
      overallConfidence: extraction.overallConfidence,
    }),
    [extraction],
  );
  const { state, status, commit, whenSaved, adopt } = useReviewState({
    documentId: document.id,
    extractionId: extraction.id,
    original: extraction.original,
    initial: serverState,
  });
  // The page refreshes itself when the document changes; take over what someone else saved.
  useEffect(() => adopt(serverState), [adopt, serverState]);

  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  }, [state]);

  const [activePath, setActivePath] = useState<string | null>(null);
  const [pageNumber, setPageNumber] = useState<number | null>(pages[0]?.number ?? null);
  const [onlyToCheck, setOnlyToCheck] = useState(false);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [busy, startTransition] = useTransition();

  const edited = useMemo(() => new Set(state.edited), [state.edited]);
  const source = sourceOf(activePath, state.reviewed);
  const activeLine = activePath ? parseLinePath(activePath) : null;
  const sourceByPerson = activePath !== null && (activeLine ? state.edited.some((path) => path.startsWith(`lines[${activeLine.key}]`)) : edited.has(activePath));

  // Where the fields are on the page being shown, for the ones whose source text was found there.
  const { sources } = view;
  const activeRegion = regionPathOf(activePath);
  const regions = useMemo<PageRegion[]>(() => {
    const lineKeys = new Set(state.reviewed.lines.map((line) => linePath(line.key)));
    return Object.entries(sources).flatMap(([path, boxes]) => {
      const onPage = boxes.filter((box) => box.page === pageNumber);
      // A line the reviewer has removed no longer has a row to select.
      if (onPage.length === 0 || (path.startsWith("lines[") && !lineKeys.has(path))) return [];
      return [{ path, label: labelOfPath(path, state.reviewed), boxes: onPage }];
    });
  }, [sources, pageNumber, state.reviewed]);
  // What the second extractor read for the selected value, when the two differ.
  const disputed = alternativeAt(extraction.consensus, edited, activePath);
  const alternative =
    disputed && activePath
      ? {
          text: disputed.text,
          onUse: editable && disputed.usable ? () => void commit({ op: "set", path: activePath, value: disputed.value }) : null,
        }
      : null;
  const hasPlaces = Object.keys(sources).length > 0;
  const notLocated = hasPlaces && Boolean(source?.evidence) && activeRegion !== null && !(activeRegion in sources);

  const context = useMemo<ReviewFormContextValue>(
    () => ({
      state,
      original: extraction.original,
      edited,
      consensus: extraction.consensus,
      editable,
      thresholds: view.thresholds,
      onlyToCheck,
      activePath,
      setActivePath: (path: string) => {
        setActivePath(path);
        // Show the page the value was read from: where it was found, or else where the extractor says it is.
        const region = regionPathOf(path);
        const page = (region ? sources[region]?.[0]?.page : undefined) ?? sourceOf(path, latest.current.reviewed)?.page;
        if (page && pages.some((candidate) => candidate.number === page)) setPageNumber(page);
      },
      commit,
    }),
    [state, extraction.original, extraction.consensus, edited, editable, view.thresholds, onlyToCheck, activePath, commit, pages, sources],
  );

  const validate = (overrideReason?: string) =>
    startTransition(async () => {
      if (!(await whenSaved())) return;
      const result = await validateDocument({ documentId: document.id, extractionId: extraction.id, overrideReason });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setOverrideOpen(false);
      toast.success(t.actions.validated);
      if (nextId) router.push(documentHref(nextId));
    });

  const startValidation = () =>
    startTransition(async () => {
      // An edit still being typed is saved by leaving its field first.
      if (window.document.activeElement instanceof HTMLElement) window.document.activeElement.blur();
      if (!(await whenSaved())) return;
      if (latest.current.issues.some((issue) => issue.severity === "error")) setOverrideOpen(true);
      else validate();
    });

  const reopen = () =>
    startTransition(async () => {
      const result = await reopenDocument(document.id);
      if (result.ok) toast.success(t.readOnly.reopened);
      else toast.error(result.error);
    });

  const validated = document.status === "validated" || document.status === "exported";
  const errorMessages = state.issues
    .filter((issue) => issue.severity === "error")
    .map((issue) => `${labelOfPath(issue.path, state.reviewed)}. ${issueMessage(issue)}`);

  return (
    <ReviewFormContext.Provider value={context}>
      <SplitPanes
        left={
          <PageViewer
            documentId={document.id}
            pages={pages}
            pageNumber={pageNumber}
            onPageChange={setPageNumber}
            regions={regions}
            activeRegion={activeRegion}
            onRegionSelect={(path) => {
              // Selecting on the page works even when the field is filtered out of the form.
              context.setActivePath(path);
              focusPath(path);
            }}
          >
            <SourceStrip source={source} byPerson={sourceByPerson} notLocated={notLocated} alternative={alternative} />
          </PageViewer>
        }
        right={
          <section
            aria-label={t.form.label}
            className="flex min-h-0 flex-1 flex-col"
            onKeyDown={(event) => {
              if (editable && event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                startValidation();
              }
            }}
          >
            <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b px-3">
              <h2 className="text-sm font-semibold">{t.form.label}</h2>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <Switch size="sm" checked={onlyToCheck} onCheckedChange={setOnlyToCheck} />
                {t.form.onlyToCheck}
              </label>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {document.overrideReason && (
                <p className="border-b bg-caution-soft px-3 py-2 text-sm text-caution-ink">
                  <span className="font-medium">{t.readOnly.overrideReason} </span>
                  {document.overrideReason}
                </p>
              )}
              <ValidationPanel />
              <ReviewForm
                document={document}
                extraction={extraction}
                corrections={view.corrections}
                suggestedSplit={view.suggestedSplit}
                canCompare={view.versions.length > 1}
                onCompare={() => onCompareOpenChange(true)}
              />
            </div>

            <div className="flex min-h-12 shrink-0 items-center justify-between gap-3 border-t px-3 py-2">
              {editable ? (
                <>
                  <span className="inline-flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
                    <Lamp tone={SAVE_TONE[status]} working={status === "saving"} className="size-2" />
                    {t.saveState[status]}
                  </span>
                  <Button type="button" disabled={busy} onClick={startValidation} title={t.actions.validateShortcut}>
                    {busy ? t.actions.validating : nextId ? t.actions.validateNext : t.actions.validate}
                  </Button>
                </>
              ) : (
                <>
                  <p className="min-w-0 flex-1 text-sm text-muted-foreground">
                    {validated && document.validatedAt
                      ? `${
                          document.validatedBy
                            ? t.readOnly.validatedBy(document.validatedBy, formatDateTime(document.validatedAt))
                            : t.readOnly.validated(formatDateTime(document.validatedAt))
                        } ${t.readOnly.locked}`
                      : t.readOnly.locked}
                  </p>
                  {validated && (
                    <Button type="button" variant="outline" className="shrink-0" disabled={busy} onClick={reopen}>
                      {t.readOnly.reopen}
                    </Button>
                  )}
                </>
              )}
            </div>
          </section>
        }
      />

      <OverrideDialog open={overrideOpen} onOpenChange={setOverrideOpen} errors={errorMessages} pending={busy} onConfirm={(reason) => validate(reason)} />
      {view.versions.length > 1 && (
        <CompareDialog
          open={compareOpen}
          onOpenChange={onCompareOpenChange}
          documentId={document.id}
          current={state.reviewed}
          currentVersion={extraction.version}
          versions={view.versions}
          canSwitch={editable}
        />
      )}
    </ReviewFormContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// A document without data to review: still processing, illegible or failed
// ---------------------------------------------------------------------------

/** The document on its own, for statuses with nothing to review yet. */
function PlainViewer({ view }: { view: ReviewView }) {
  const [pageNumber, setPageNumber] = useState<number | null>(view.pages[0]?.number ?? null);
  return <PageViewer documentId={view.document.id} pages={view.pages} pageNumber={pageNumber} onPageChange={setPageNumber} />;
}

function StatusPane({ view, isAdmin, onDialog }: { view: ReviewView; isAdmin: boolean; onDialog: (dialog: DialogName) => void }) {
  const { document } = view;
  const t = es.review;
  const failure =
    document.status === "failed"
      ? document.errorCode && document.errorCode in es.documentError
        ? es.documentError[document.errorCode as DocumentErrorCode]
        : es.documentError.unexpected
      : null;

  return (
    <div className="space-y-4 p-6">
      <StatusLamp status={document.status} className="text-base font-medium" />

      {WORKING.includes(document.status) && <p className="max-w-prose text-sm text-muted-foreground">{t.working}</p>}

      {document.status === "illegible" && (
        <>
          <div className="max-w-prose rounded-md bg-caution-soft px-3 py-2 text-sm text-caution-ink">
            {document.illegibleReason && (
              <p>
                <span className="font-medium">{t.illegibleReason}: </span>
                {document.illegibleReason}
              </p>
            )}
            <p className={document.illegibleReason ? "mt-1" : undefined}>{t.illegibleNext}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin ? (
              <Button type="button" variant="outline" onClick={() => onDialog("force")}>
                {t.actions.forceExtract}
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">{t.actions.forceAdminOnly}</p>
            )}
          </div>
        </>
      )}

      {failure && (
        <>
          <p className="max-w-prose rounded-md bg-stop-soft px-3 py-2 text-sm text-stop-ink">
            <span className="font-medium">{t.error}: </span>
            {failure}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {/* Trying again cannot help while the type itself is the problem. */}
            {document.errorCode !== "unsupported_doc_type" && <RetryButton documentId={document.id} />}
            <Button type="button" variant="outline" size="sm" onClick={() => onDialog("type")}>
              {t.actions.changeType}
            </Button>
          </div>
        </>
      )}

      {!WORKING.includes(document.status) && document.status !== "illegible" && !failure && (
        <p className="max-w-prose text-sm text-muted-foreground">{t.noData}</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The whole screen
// ---------------------------------------------------------------------------

export function ReviewWorkspace({ view, isAdmin }: { view: ReviewView; isAdmin: boolean }) {
  const { document, extraction, queue } = view;
  const t = es.review;
  const [dialog, setDialog] = useState<DialogName>(null);
  const [queueOpen, setQueueOpen] = useStoredPreference("ingesta.revision.lote", 1);

  const editable = extraction !== null && EDITABLE.includes(document.status);
  const reviewable = extraction !== null && !WORKING.includes(document.status) && document.status !== "failed" && document.status !== "illegible";

  const position = queue.findIndex((item) => item.id === document.id);
  const previous = position > 0 ? queue[position - 1] : null;
  const next = position >= 0 && position < queue.length - 1 ? queue[position + 1] : null;
  // After validating, go to the next document that still needs a person (wrapping around the batch).
  const pending = position >= 0 ? [...queue.slice(position + 1), ...queue.slice(0, position)].find((item) => EDITABLE.includes(item.status)) : undefined;

  const type = document.docType ? `${es.docType[document.docType]}${document.docSubtype ? ` ${document.docSubtype}` : ""}` : null;
  const back = document.batchId ? { href: `/carga?lote=${document.batchId}`, label: t.backToBatch } : { href: "/inicio", label: t.back };
  const closeDialog = (open: boolean) => {
    if (!open) setDialog(null);
  };

  return (
    <div data-review className="flex h-dvh flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b bg-card px-3">
        <Button asChild variant="ghost" size="icon-sm" title={back.label}>
          <Link href={back.href} aria-label={back.label}>
            <ArrowLeftIcon aria-hidden />
          </Link>
        </Button>
        <h1 className="min-w-0 truncate text-sm font-semibold" title={document.filename}>
          {document.filename}
          {document.pageRange && (
            <span className="ml-2 font-normal text-muted-foreground">{es.documents.pagesOfFile(document.pageRange.start, document.pageRange.end)}</span>
          )}
        </h1>
        {type && <span className="shrink-0 text-sm text-muted-foreground">{type}</span>}
        <StatusLamp status={document.status} className="shrink-0 text-sm" />

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {queue.length > 1 && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-pressed={queueOpen === 1}
                aria-label={queueOpen === 1 ? t.queue.hide : t.queue.show}
                title={queueOpen === 1 ? t.queue.hide : t.queue.show}
                onClick={() => setQueueOpen(queueOpen === 1 ? 0 : 1)}
              >
                <ListIcon aria-hidden />
              </Button>
              {previous ? (
                <Button asChild variant="ghost" size="icon-sm" title={t.queue.previous}>
                  <Link href={documentHref(previous.id)} aria-label={t.queue.previous}>
                    <ChevronLeftIcon aria-hidden />
                  </Link>
                </Button>
              ) : (
                <Button type="button" variant="ghost" size="icon-sm" disabled aria-label={t.queue.previous}>
                  <ChevronLeftIcon aria-hidden />
                </Button>
              )}
              <span className="px-1 text-sm whitespace-nowrap text-muted-foreground">{t.queue.position(position + 1, queue.length)}</span>
              {next ? (
                <Button asChild variant="ghost" size="icon-sm" title={t.queue.next}>
                  <Link href={documentHref(next.id)} aria-label={t.queue.next}>
                    <ChevronRightIcon aria-hidden />
                  </Link>
                </Button>
              ) : (
                <Button type="button" variant="ghost" size="icon-sm" disabled aria-label={t.queue.next}>
                  <ChevronRightIcon aria-hidden />
                </Button>
              )}
            </>
          )}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="ml-2">
                {t.actions.more}
                <ChevronDownIcon aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-60">
              <DropdownMenuItem disabled={!REEXTRACTABLE.includes(document.status)} onSelect={() => setDialog("reextract")}>
                {t.actions.reextract}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!TYPE_CHANGEABLE.includes(document.status)} onSelect={() => setDialog("type")}>
                {t.actions.changeType}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!reviewable || view.versions.length < 2} onSelect={() => setDialog("compare")}>
                {t.actions.compare}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={extraction === null} onSelect={() => setDialog("export")}>
                {t.actions.export}
              </DropdownMenuItem>
              <DropdownMenuItem disabled>
                {t.actions.continueEnrich}
                <span className="ml-auto pl-3 text-xs">{es.common.comingSoon}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {queueOpen === 1 && queue.length > 1 && <QueueRail queue={queue} currentId={document.id} />}
        {reviewable && extraction ? (
          <ReviewSession
            view={view}
            extraction={extraction}
            editable={editable}
            nextId={pending?.id ?? null}
            compareOpen={dialog === "compare"}
            onCompareOpenChange={(open) => setDialog(open ? "compare" : null)}
          />
        ) : (
          <SplitPanes
            left={<PlainViewer view={view} />}
            right={<StatusPane view={view} isAdmin={isAdmin} onDialog={setDialog} />}
          />
        )}
      </div>

      <ReextractDialog
        open={dialog === "reextract"}
        onOpenChange={closeDialog}
        documentId={document.id}
        extractors={view.extractors}
      />
      <ChangeTypeDialog open={dialog === "type"} onOpenChange={closeDialog} documentId={document.id} current={document.docType} />
      {isAdmin && <ForceExtractDialog open={dialog === "force"} onOpenChange={closeDialog} documentId={document.id} />}
      {extraction && (
        <ExportDialog
          target={{ kind: "document", documentId: document.id, validated: document.status === "validated" || document.status === "exported" }}
          open={dialog === "export"}
          onOpenChange={closeDialog}
        />
      )}
    </div>
  );
}
