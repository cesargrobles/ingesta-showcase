import type { Metadata } from "next";
import Link from "next/link";
import { UploadIcon } from "lucide-react";
import { DocumentFilters } from "@/components/documents/document-filters";
import { DocumentsTable } from "@/components/documents/documents-table";
import { LiveRefresh } from "@/components/documents/live-refresh";
import { Pagination } from "@/components/documents/pagination";
import { PipelineTrack } from "@/components/documents/pipeline-track";
import { ConfidenceLamp } from "@/components/documents/status-lamp";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { es } from "@/i18n/es";
import { getCurrentUser } from "@/lib/auth/session";
import { loadSettings } from "@/lib/config/settings-store";
import { parseDocumentFilters } from "@/lib/documents/filters";
import { getDashboardStats, listDocuments } from "@/lib/documents/queries";
import { countGroup, STATUS_GROUP_SLUGS } from "@/lib/documents/status-groups";
import { formatMoney, formatNumber } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: es.home.title };
/** Retrying a document starts the worker after the response. */
export const maxDuration = 300;

function Figure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-base font-medium">{children}</dd>
    </div>
  );
}

export default async function HomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await getCurrentUser();
  const filters = parseDocumentFilters(await searchParams);
  const [stats, list, settings] = await Promise.all([getDashboardStats(), listDocuments(filters), loadSettings(await createClient())]);

  const anyDocuments = Object.values(stats.byStatus).some((count) => (count ?? 0) > 0);
  const filtered = Boolean(filters.group || filters.docType || filters.search || filters.supplier || filters.from || filters.to);
  const { figures } = es.home;

  return (
    <>
      <PageHeader
        title={es.home.title}
        subtitle={es.home.subtitle}
        actions={
          <Button asChild>
            <Link href="/carga">
              <UploadIcon aria-hidden />
              {es.home.uploadCta}
            </Link>
          </Button>
        }
      />
      {/* While documents are being processed, keep the page fresh even if the live connection drops. */}
      <LiveRefresh poll={countGroup(stats.byStatus, "working") > 0} />

      {!anyDocuments ? (
        <div className="px-6 py-16">
          <h2 className="text-base font-medium">{es.home.emptyTitle}</h2>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">{es.home.emptyBody}</p>
          <Button asChild className="mt-4">
            <Link href="/carga">{es.home.uploadCta}</Link>
          </Button>
        </div>
      ) : (
        <>
          <section className="border-b bg-card px-6 pt-6 pb-5">
            <PipelineTrack byStatus={stats.byStatus} active={filters.group} />
            <dl aria-label={figures.label} className="mt-6 flex flex-wrap gap-x-10 gap-y-3 border-t pt-4">
              <Figure label={figures.today}>{formatNumber(stats.processedToday, 0)}</Figure>
              <Figure label={figures.week}>{formatNumber(stats.processedWeek, 0)}</Figure>
              <Figure label={figures.confidence}>
                <ConfidenceLamp value={stats.averageConfidence} thresholds={settings.confidence} />
              </Figure>
              <Figure label={figures.cost}>
                {stats.costsMonth.length > 0
                  ? stats.costsMonth.map((cost) => formatMoney(cost.amount, cost.currency)).join(" + ")
                  : es.common.noValue}
              </Figure>
            </dl>
          </section>

          <section className="px-6 py-4">
            <DocumentFilters
              values={{
                search: filters.search,
                group: filters.group,
                docType: filters.docType,
                supplier: filters.supplier,
                from: filters.from,
                to: filters.to,
              }}
            />
          </section>

          {list.rows.length === 0 ? (
            <div className="px-6 py-10">
              <h2 className="text-base font-medium">{filtered ? es.home.noResultsTitle : es.home.emptyTitle}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{filtered ? es.home.noResultsBody : es.home.emptyBody}</p>
            </div>
          ) : (
            <section className="mx-6 mb-6 border bg-card">
              <DocumentsTable rows={list.rows} thresholds={settings.confidence} variant="dashboard" />
              <Pagination
                page={list.page}
                pageCount={list.pageCount}
                total={list.total}
                params={{
                  q: filters.search,
                  estado: filters.group ? STATUS_GROUP_SLUGS[filters.group] : undefined,
                  tipo: filters.docType,
                  proveedor: filters.supplier,
                  desde: filters.from,
                  hasta: filters.to,
                }}
              />
            </section>
          )}
        </>
      )}
    </>
  );
}
