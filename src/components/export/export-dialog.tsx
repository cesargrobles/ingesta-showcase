"use client";

import { useId, useState, useTransition } from "react";
import { DownloadIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { es } from "@/i18n/es";
import { exportBatch, exportDocument, exportGoldSet, type ExportResult } from "@/lib/export/actions";
import { EXPORT_FORMATS, type ExportFormat } from "@/lib/export/registry";

/** Hands a finished export to the browser, which saves it under the name the link carries. */
function download(url: string) {
  const link = document.createElement("a");
  link.href = url;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
}

/** Runs an export and reports how it went. */
function useExport() {
  const [pending, startTransition] = useTransition();
  const run = (action: () => Promise<ExportResult>, onDone?: () => void) =>
    startTransition(async () => {
      let result: ExportResult;
      try {
        result = await action();
      } catch {
        result = { ok: false, error: es.export.failed };
      }
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      download(result.url);
      toast.success(es.export.done(result.count));
      onDone?.();
    });
  return { pending, run };
}

export type ExportTarget =
  /** `validated` says whether exporting will move the document to "exported". */
  | { kind: "document"; documentId: string; validated: boolean }
  | { kind: "batch"; batchId: string };

/** Lets a person choose the format and exports a document or a batch. */
export function ExportDialog({ target, open, onOpenChange }: { target: ExportTarget; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = es.export;
  const group = useId();
  const [format, setFormat] = useState<ExportFormat>("xlsx");
  const [includeUnvalidated, setIncludeUnvalidated] = useState(false);
  const { pending, run } = useExport();

  const submit = () =>
    run(
      () =>
        target.kind === "document"
          ? exportDocument({ documentId: target.documentId, format })
          : exportBatch({ batchId: target.batchId, format, includeUnvalidated }),
      () => onOpenChange(false),
    );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{target.kind === "document" ? t.documentTitle : t.batchTitle}</DialogTitle>
          <DialogDescription>
            {target.kind === "document" ? (target.validated ? t.validatedDocument : t.unvalidatedDocument) : t.validatedOnly}
          </DialogDescription>
        </DialogHeader>

        <fieldset className="space-y-1">
          <legend className="mb-1 text-sm">{t.format}</legend>
          {EXPORT_FORMATS.map((option) => (
            <label key={option} className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent has-checked:bg-accent">
              <input
                type="radio"
                name={group}
                value={option}
                checked={format === option}
                onChange={() => setFormat(option)}
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              <span>
                <span className="block font-medium">{t.formats[option].label}</span>
                <span className="block text-xs text-muted-foreground">{t.formats[option].hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {target.kind === "batch" && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={includeUnvalidated}
              onChange={(event) => setIncludeUnvalidated(event.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-primary"
            />
            <span>
              {t.includeUnvalidated}
              <span className="block text-xs text-muted-foreground">{t.includeUnvalidatedHint}</span>
            </span>
          </label>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {es.common.cancel}
          </Button>
          <Button type="button" disabled={pending} onClick={submit}>
            <DownloadIcon aria-hidden />
            {pending ? t.exporting : t.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** "Exportar lote" with its dialog, for the batch view. */
export function ExportBatchButton({ batchId }: { batchId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <DownloadIcon aria-hidden />
        {es.export.batchButton}
      </Button>
      <ExportDialog target={{ kind: "batch", batchId }} open={open} onOpenChange={setOpen} />
    </>
  );
}

/** Exports the gold set at once: it has a single format. */
export function ExportGoldButton() {
  const { pending, run } = useExport();
  return (
    <Button type="button" variant="outline" disabled={pending} onClick={() => run(exportGoldSet)}>
      <DownloadIcon aria-hidden />
      {pending ? es.export.exporting : es.export.gold.button}
    </Button>
  );
}
