import Link from "next/link";
import { DocumentsTable } from "@/components/documents/documents-table";
import { LiveRefresh } from "@/components/documents/live-refresh";
import type { ConfidenceThresholds } from "@/components/documents/status-lamp";
import { ExportBatchButton } from "@/components/export/export-dialog";
import { Button } from "@/components/ui/button";
import { es } from "@/i18n/es";
import type { BatchView } from "@/lib/documents/queries";
import { IN_PROGRESS_STATUSES } from "@/lib/domain/status";
import { formatDateTime, formatMoney } from "@/lib/format";

/** What a batch produced: its documents with their live status, and what it cost. */
export function BatchPanel({ batch, thresholds }: { batch: BatchView; thresholds: ConfidenceThresholds }) {
  const { batch: text } = es.upload;
  const working = batch.documents.filter((document) => IN_PROGRESS_STATUSES.includes(document.status)).length;
  const total = batch.documents.length;

  return (
    <div className="space-y-4">
      <LiveRefresh batchId={batch.id} poll={working > 0} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold">{batch.label ?? text.untitled}</h2>
          <p className="text-sm text-muted-foreground">
            {text.uploadedAt(formatDateTime(batch.createdAt))}
            <span className="ml-3" aria-live="polite">{text.progress(total - working, total)}</span>
          </p>
        </div>
        <dl className="text-right">
          <dt className="text-xs text-muted-foreground">{text.cost}</dt>
          <dd className="text-base font-medium">
            {batch.costs.length > 0 ? batch.costs.map((cost) => formatMoney(cost.amount, cost.currency, 4)).join(" + ") : (
              <span className="text-sm font-normal text-muted-foreground">{text.costPending}</span>
            )}
          </dd>
        </dl>
      </div>

      {total === 0 ? (
        <p className="text-sm text-muted-foreground">{text.empty}</p>
      ) : (
        <section className="border bg-card">
          <DocumentsTable rows={batch.documents} thresholds={thresholds} variant="batch" />
        </section>
      )}

      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline">
          <Link href="/carga">{text.uploadMore}</Link>
        </Button>
        {total > 0 && <ExportBatchButton batchId={batch.id} />}
      </div>
    </div>
  );
}
