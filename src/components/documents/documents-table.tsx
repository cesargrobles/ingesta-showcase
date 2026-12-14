import Link from "next/link";
import { es } from "@/i18n/es";
import type { DocType, PipelineStageId } from "@/lib/domain/document";
import type { DocumentListRow } from "@/lib/documents/queries";
import { formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import type { DocumentErrorCode } from "@/lib/pipeline/errors";
import { cn } from "@/lib/utils";
import { RetryButton } from "./retry-button";
import { ConfidenceLamp, StatusLamp, type ConfidenceThresholds } from "./status-lamp";

const TH = "border-b px-2.5 py-2 text-left text-xs font-medium whitespace-nowrap text-muted-foreground";
const TD = "border-b px-2.5 py-2.5 align-top";

function Empty() {
  return <span className="text-muted-foreground">{es.common.noValue}</span>;
}

function typeLabel(row: DocumentListRow): string | null {
  if (!row.docType) return null;
  const type = es.docType[row.docType as DocType] ?? row.docType;
  return row.docSubtype ? `${type} ${row.docSubtype}` : type;
}

/** What to tell the user under the status when a document stopped. Never a raw technical message. */
function stopReason(row: DocumentListRow): string | null {
  if (row.status === "failed") {
    return row.errorCode && row.errorCode in es.documentError
      ? es.documentError[row.errorCode as DocumentErrorCode]
      : es.documentError.unexpected;
  }
  if (row.status === "illegible") return row.illegibleReason;
  return null;
}

/**
 * The document list. "dashboard" shows where each document is in the flow;
 * "batch" shows what a batch produced and what it cost.
 */
export function DocumentsTable({
  rows,
  thresholds,
  variant,
}: {
  rows: DocumentListRow[];
  thresholds: ConfidenceThresholds;
  variant: "dashboard" | "batch";
}) {
  const dashboard = variant === "dashboard";
  const { columns } = es.documents;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm" aria-label={es.documents.tableLabel}>
        <thead>
          <tr>
            <th scope="col" className={TH}>{columns.file}</th>
            <th scope="col" className={TH}>{columns.type}</th>
            <th scope="col" className={TH}>{columns.supplier}</th>
            <th scope="col" className={TH}>{columns.number}</th>
            {dashboard && <th scope="col" className={cn(TH, "text-right")}>{columns.total}</th>}
            {dashboard && <th scope="col" className={TH}>{columns.created}</th>}
            {!dashboard && <th scope="col" className={cn(TH, "text-right")}>{columns.pages}</th>}
            <th scope="col" className={TH}>{columns.status}</th>
            {dashboard && <th scope="col" className={TH}>{columns.phase}</th>}
            <th scope="col" className={TH}>{columns.confidence}</th>
            {dashboard && <th scope="col" className={TH}>{columns.model}</th>}
            {!dashboard && <th scope="col" className={cn(TH, "text-right")}>{columns.cost}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const reason = stopReason(row);
            return (
              <tr key={row.id} className="hover:bg-accent/50">
                <td className={cn(TD, "max-w-52")}>
                  <Link href={`/carga/revision/${row.id}`} className="block truncate font-medium underline-offset-4 hover:underline" title={row.filename}>
                    {row.filename}
                  </Link>
                  {row.pageRange && (
                    <span className="text-xs text-muted-foreground">{es.documents.pagesOfFile(row.pageRange.start, row.pageRange.end)}</span>
                  )}
                </td>
                <td className={cn(TD, "whitespace-nowrap")}>{typeLabel(row) ?? <Empty />}</td>
                <td className={cn(TD, "max-w-48")}>
                  {row.supplierName || row.supplierNif ? (
                    <>
                      <span className="block truncate" title={row.supplierName ?? undefined}>{row.supplierName ?? row.supplierNif}</span>
                      {row.supplierName && row.supplierNif && <span className="font-mono text-xs text-muted-foreground">{row.supplierNif}</span>}
                    </>
                  ) : (
                    <Empty />
                  )}
                </td>
                <td className={cn(TD, "font-mono whitespace-nowrap")}>{row.documentNumber ?? <Empty />}</td>
                {dashboard && (
                  <td className={cn(TD, "text-right whitespace-nowrap")}>
                    {row.totalAmount !== null ? formatMoney(row.totalAmount, row.currency) : <Empty />}
                  </td>
                )}
                {dashboard && <td className={cn(TD, "whitespace-nowrap")}>{formatDateTime(row.createdAt)}</td>}
                {!dashboard && <td className={cn(TD, "text-right")}>{row.pageCount !== null ? formatNumber(row.pageCount, 0) : <Empty />}</td>}
                <td className={cn(TD, "max-w-60 min-w-40")}>
                  <StatusLamp status={row.status} />
                  {/* Two lines here; the whole reason is on the document's own page and in the tooltip. */}
                  {reason && <p className="mt-1 line-clamp-2 text-xs leading-snug text-muted-foreground" title={reason}>{reason}</p>}
                  {row.status === "failed" && (
                    <div className="mt-1.5">
                      <RetryButton documentId={row.id} />
                    </div>
                  )}
                </td>
                {dashboard && <td className={cn(TD, "whitespace-nowrap")}>{es.stage[row.phase as PipelineStageId] ?? row.phase}</td>}
                <td className={TD}>
                  <ConfidenceLamp value={row.confidence} thresholds={thresholds} />
                </td>
                {dashboard && <td className={cn(TD, "text-xs whitespace-nowrap text-muted-foreground")}>{row.model ?? <Empty />}</td>}
                {!dashboard && (
                  <td className={cn(TD, "text-right whitespace-nowrap")}>
                    {row.cost !== null ? formatMoney(row.cost, row.costCurrency, 4) : <Empty />}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
