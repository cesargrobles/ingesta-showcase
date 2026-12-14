"use client";

import { useEffect, useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { es } from "@/i18n/es";
import type { ActionResult } from "@/lib/documents/actions";
import { DOC_TYPES, type DocType } from "@/lib/domain/document";
import type { AlbaranExtraction } from "@/lib/extraction/schema/albaran";
import { formatDateTime } from "@/lib/format";
import {
  changeDocumentType,
  forceExtraction,
  loadExtractionVersion,
  reextractDocument,
  selectExtractionVersion,
  type ComparedVersion,
} from "@/lib/review/actions";
import { compareExtractions, type DifferenceTarget } from "@/lib/review/compare";
import type { ExtractionVersion } from "@/lib/review/queries";
import { HEADER_FIELD_KIND, LINE_CELL_KIND, TRANSPORT_FIELD_KIND } from "@/lib/review/reviewed";
import { displayValue, type ValueKind } from "./fields";

const SELECT =
  "h-8 w-full rounded-md border border-input bg-card px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30";
const TEXTAREA =
  "min-h-20 w-full rounded-md border border-input bg-card px-2 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30";
const LABEL = "mb-1 block text-sm";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Runs an action from a dialog: shows the outcome and closes the dialog when it worked. */
function useDialogAction(onOpenChange: (open: boolean) => void) {
  const [pending, startTransition] = useTransition();
  const run = (action: () => Promise<ActionResult>, success: string) =>
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        toast.success(success);
        onOpenChange(false);
      } else {
        toast.error(result.error);
      }
    });
  return { pending, run };
}

/** Asks for the reason to validate a document that still has errors. */
export function OverrideDialog({
  open,
  onOpenChange,
  errors,
  pending,
  onConfirm,
}: DialogProps & { errors: string[]; pending: boolean; onConfirm: (reason: string) => void }) {
  const t = es.review.actions;
  const id = useId();
  const [reason, setReason] = useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.blockedTitle}</DialogTitle>
          <DialogDescription>{t.blockedBody}</DialogDescription>
        </DialogHeader>
        <ul className="list-disc space-y-1 pl-5 text-sm text-stop-ink">
          {errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
        <div>
          <label htmlFor={id} className={LABEL}>
            {t.reason}
          </label>
          <textarea id={id} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} className={TEXTAREA} />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {es.common.cancel}
          </Button>
          <Button type="button" disabled={pending || reason.trim().length < 5} onClick={() => onConfirm(reason.trim())}>
            {pending ? t.validating : t.validateAnyway}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Queues a new extraction, with the default extractor or another one. */
export function ReextractDialog({
  open,
  onOpenChange,
  documentId,
  extractors,
}: DialogProps & { documentId: string; extractors: { id: string; label: string }[] }) {
  const t = es.review.actions;
  const id = useId();
  // Empty means "as configured in Ajustes", which runs both extractors when consensus is on.
  const [extractor, setExtractor] = useState("");
  const { pending, run } = useDialogAction(onOpenChange);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.reextractTitle}</DialogTitle>
          <DialogDescription>{t.reextractBody}</DialogDescription>
        </DialogHeader>
        {extractors.length > 0 ? (
          <div>
            <label htmlFor={id} className={LABEL}>
              {t.extractor}
            </label>
            <select id={id} value={extractor} onChange={(event) => setExtractor(event.target.value)} className={SELECT}>
              <option value="">{t.defaultExtractor}</option>
              {extractors.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <p className="text-sm text-stop-ink">{es.upload.noExtractor}</p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {es.common.cancel}
          </Button>
          <Button
            type="button"
            disabled={pending || extractors.length === 0}
            onClick={() => run(() => reextractDocument({ documentId, extractor: extractor || null }), t.reextractQueued)}
          >
            {t.reextractConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Sets the document type by hand. */
export function ChangeTypeDialog({ open, onOpenChange, documentId, current }: DialogProps & { documentId: string; current: DocType | null }) {
  const t = es.review.actions;
  const id = useId();
  const [docType, setDocType] = useState<DocType>(current ?? "albaran");
  const { pending, run } = useDialogAction(onOpenChange);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.changeType}</DialogTitle>
          <DialogDescription>{t.changeTypeBody}</DialogDescription>
        </DialogHeader>
        <div>
          <label htmlFor={id} className={LABEL}>
            {t.docType}
          </label>
          <select id={id} value={docType} onChange={(event) => setDocType(event.target.value as DocType)} className={SELECT}>
            {DOC_TYPES.map((type) => (
              <option key={type} value={type}>
                {es.docType[type]}
              </option>
            ))}
          </select>
          {docType !== "albaran" && <p className="mt-2 text-sm text-caution-ink">{t.changeTypeUnsupported}</p>}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {es.common.cancel}
          </Button>
          <Button type="button" disabled={pending || docType === current} onClick={() => run(() => changeDocumentType({ documentId, docType }), t.typeChanged)}>
            {t.changeTypeConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Sends an illegible document to extraction anyway, with a logged reason. */
export function ForceExtractDialog({ open, onOpenChange, documentId }: DialogProps & { documentId: string }) {
  const t = es.review.actions;
  const id = useId();
  const [reason, setReason] = useState("");
  const { pending, run } = useDialogAction(onOpenChange);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.forceTitle}</DialogTitle>
          <DialogDescription>{t.forceBody}</DialogDescription>
        </DialogHeader>
        <div>
          <label htmlFor={id} className={LABEL}>
            {t.reason}
          </label>
          <textarea id={id} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} className={TEXTAREA} />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {es.common.cancel}
          </Button>
          <Button
            type="button"
            disabled={pending || reason.trim().length < 5}
            onClick={() => run(() => forceExtraction({ documentId, reason: reason.trim() }), t.forced)}
          >
            {t.forceExtract}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function targetLabel(target: DifferenceTarget): string {
  switch (target.kind) {
    case "header":
      return es.headerField[target.field];
    case "subtype":
      return es.review.form.subtype;
    case "currency":
      return es.review.form.currency;
    case "transport":
      return es.transportField[target.field];
    case "line":
      return es.review.validation.line(target.line);
    case "cell":
      return es.review.validation.line(target.line, es.lineCell[target.cell]);
  }
}

function targetKind(target: DifferenceTarget): ValueKind {
  switch (target.kind) {
    case "header":
      return HEADER_FIELD_KIND[target.field];
    case "subtype":
      return "subtype";
    case "currency":
      return "currency";
    case "transport":
      return TRANSPORT_FIELD_KIND[target.field];
    case "line":
      return "text";
    case "cell":
      return LINE_CELL_KIND[target.cell];
  }
}

/** Shows where two extractions of the document differ, and lets the reviewer switch to the other one. */
export function CompareDialog({
  open,
  onOpenChange,
  documentId,
  current,
  currentVersion,
  versions,
  canSwitch,
}: DialogProps & {
  documentId: string;
  /** The working copy on screen. */
  current: AlbaranExtraction;
  currentVersion: number;
  versions: ExtractionVersion[];
  canSwitch: boolean;
}) {
  const t = es.review.versions;
  const id = useId();
  const others = versions.filter((version) => !version.current);
  const [otherId, setOtherId] = useState(others[0]?.id ?? "");
  const [loadedVersion, setLoadedVersion] = useState<(ComparedVersion & { id: string }) | null>(null);
  const { pending, run } = useDialogAction(onOpenChange);

  useEffect(() => {
    if (!open || !otherId) return;
    let cancelled = false;
    void loadExtractionVersion({ documentId, extractionId: otherId }).then((result) => {
      if (cancelled) return;
      if (result.ok) setLoadedVersion({ ...result.compared, id: otherId });
      else toast.error(result.error);
    });
    return () => {
      cancelled = true;
    };
  }, [open, otherId, documentId]);

  const other = loadedVersion?.id === otherId ? loadedVersion : null;
  const differences = other ? compareExtractions(current, other.reviewed) : [];
  const cell = (target: DifferenceTarget, value: unknown) => {
    // A line only one version has: that side shows its description, the other side nothing.
    if (target.kind === "line") return value === null ? es.common.noValue : (value as string) || t.onlyHere;
    return displayValue(targetKind(target), value) || es.common.noValue;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{other ? (differences.length === 0 ? t.same : t.differences(differences.length)) : t.loading}</DialogDescription>
        </DialogHeader>
        <div>
          <label htmlFor={id} className={LABEL}>
            {t.compareWith}
          </label>
          <select id={id} value={otherId} onChange={(event) => setOtherId(event.target.value)} className={SELECT}>
            {others.map((version) => (
              <option key={version.id} value={version.id}>
                {t.option(version.version, version.label, formatDateTime(version.createdAt))}
              </option>
            ))}
          </select>
        </div>
        {other && differences.length > 0 && (
          <div className="max-h-[50vh] overflow-auto border">
            <table className="w-full table-fixed border-collapse text-sm">
              <thead className="sticky top-0 bg-card">
                <tr>
                  <th scope="col" className="w-44 border-b px-2 py-1.5 text-left text-xs font-medium text-muted-foreground">
                    {t.field}
                  </th>
                  <th scope="col" className="border-b border-l px-2 py-1.5 text-left text-xs font-medium text-muted-foreground">
                    {t.current(currentVersion)}
                  </th>
                  <th scope="col" className="border-b border-l px-2 py-1.5 text-left text-xs font-medium text-muted-foreground">
                    {t.version(other.version)}
                  </th>
                </tr>
              </thead>
              <tbody>
                {differences.map((difference, index) => (
                  <tr key={index}>
                    <th scope="row" className="border-b px-2 py-1 text-left font-normal text-muted-foreground">
                      {targetLabel(difference.target)}
                    </th>
                    <td className="border-b border-l px-2 py-1">{cell(difference.target, difference.left)}</td>
                    <td className="border-b border-l px-2 py-1">{cell(difference.target, difference.right)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {es.common.close}
          </Button>
          {canSwitch && other && (
            <Button type="button" disabled={pending} onClick={() => run(() => selectExtractionVersion({ documentId, extractionId: other.id }), t.used)}>
              {t.use(other.version)}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
