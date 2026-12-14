import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { RetryButton } from "@/components/documents/retry-button";
import { ConfidenceLamp, StatusLamp } from "@/components/documents/status-lamp";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { es } from "@/i18n/es";
import { getCurrentUser } from "@/lib/auth/session";
import { loadSettings } from "@/lib/config/settings-store";
import type { DocType, DocumentStatus } from "@/lib/domain/document";
import { formatDate, formatMoney } from "@/lib/format";
import type { DocumentErrorCode } from "@/lib/pipeline/errors";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: es.review.title };
export const maxDuration = 300;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-6 border-b px-3 py-2 text-sm last:border-b-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

/**
 * A document on its own. For now it shows where the document stands and why
 * it stopped; the side-by-side review view replaces this page in the next step.
 */
export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  await getCurrentUser();
  const { id } = await params;
  const db = await createClient();
  const { data: doc } = z.uuid().safeParse(id).success
    ? await db
        .from("documents")
        .select(
          "id, original_filename, status, doc_type, doc_subtype, supplier_name, supplier_nif, document_number, document_date, order_number, obra, total_amount, currency, overall_confidence, illegible_reason, error_message",
        )
        .eq("id", id)
        .maybeSingle()
    : { data: null };

  if (!doc) {
    return (
      <div className="p-6">
        <h1 className="text-lg font-semibold">{es.review.notFoundTitle}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{es.review.notFoundBody}</p>
        <Button asChild variant="outline" className="mt-4">
          <Link href="/inicio">{es.review.back}</Link>
        </Button>
      </div>
    );
  }

  const settings = await loadSettings(db);
  const status = doc.status as DocumentStatus;
  const { columns } = es.documents;
  const empty = <span className="text-muted-foreground">{es.common.noValue}</span>;
  const type = doc.doc_type ? `${es.docType[doc.doc_type as DocType] ?? doc.doc_type}${doc.doc_subtype ? ` ${doc.doc_subtype}` : ""}` : null;
  const failure =
    status === "failed"
      ? doc.error_message && doc.error_message in es.documentError
        ? es.documentError[doc.error_message as DocumentErrorCode]
        : es.documentError.unexpected
      : null;

  return (
    <>
      <PageHeader
        title={doc.original_filename}
        subtitle={es.review.title}
        actions={
          <Button asChild variant="outline">
            <Link href="/inicio">{es.review.back}</Link>
          </Button>
        }
      />
      <div className="max-w-2xl space-y-6 p-6">
        <div className="flex items-center gap-4">
          <StatusLamp status={status} className="text-base font-medium" />
          {status === "failed" && <RetryButton documentId={doc.id} />}
        </div>
        {failure && (
          <p className="rounded-md bg-stop-soft px-3 py-2 text-sm text-stop-ink">
            <span className="font-medium">{es.review.error}: </span>
            {failure}
          </p>
        )}
        {status === "illegible" && doc.illegible_reason && (
          <p className="rounded-md bg-caution-soft px-3 py-2 text-sm text-caution-ink">
            <span className="font-medium">{es.review.illegibleReason}: </span>
            {doc.illegible_reason}
          </p>
        )}

        <section aria-label={es.review.summary}>
          <dl className="border bg-card">
            <Row label={columns.type}>{type ?? empty}</Row>
            <Row label={columns.supplier}>
              {doc.supplier_name ?? empty}
              {doc.supplier_nif && <span className="ml-2 font-mono text-xs text-muted-foreground">{doc.supplier_nif}</span>}
            </Row>
            <Row label={columns.number}>{doc.document_number ? <span className="font-mono">{doc.document_number}</span> : empty}</Row>
            <Row label={es.review.date}>{doc.document_date ? formatDate(doc.document_date) : empty}</Row>
            <Row label={es.review.orderNumber}>{doc.order_number ? <span className="font-mono">{doc.order_number}</span> : empty}</Row>
            <Row label={es.review.obra}>{doc.obra ? <span className="font-mono">{doc.obra}</span> : empty}</Row>
            <Row label={columns.total}>{doc.total_amount !== null ? formatMoney(doc.total_amount, doc.currency) : empty}</Row>
            <Row label={columns.confidence}>
              <ConfidenceLamp value={doc.overall_confidence} thresholds={settings.confidence} />
            </Row>
          </dl>
        </section>

        <p className="max-w-prose text-sm text-muted-foreground">{es.review.notReady}</p>
      </div>
    </>
  );
}
