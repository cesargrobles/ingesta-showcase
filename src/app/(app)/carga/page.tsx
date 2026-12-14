import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { PhaseStepper } from "@/components/phase-stepper";
import { Button } from "@/components/ui/button";
import { BatchPanel } from "@/components/upload/batch-panel";
import { Uploader } from "@/components/upload/uploader";
import { es } from "@/i18n/es";
import { getCurrentUser } from "@/lib/auth/session";
import { loadSettings } from "@/lib/config/settings-store";
import { getBatchView, listRunnableExtractors } from "@/lib/documents/queries";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: es.upload.title };
/** Registering an upload starts the worker after the response. */
export const maxDuration = 300;

export default async function UploadPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await getCurrentUser();
  const { lote } = await searchParams;
  const batchId = Array.isArray(lote) ? lote[0] : lote;

  return (
    <>
      <PageHeader title={es.upload.title} subtitle={es.upload.subtitle} />
      <div className="space-y-8 p-6">
        <PhaseStepper current={batchId ? "extract" : "upload"} />
        {batchId ? <Batch batchId={batchId} /> : <Upload />}
      </div>
    </>
  );
}

async function Upload() {
  const { options, defaultId } = await listRunnableExtractors();
  return <Uploader extractors={options} defaultExtractorId={defaultId} />;
}

async function Batch({ batchId }: { batchId: string }) {
  const [batch, settings] = await Promise.all([getBatchView(batchId), loadSettings(await createClient())]);
  if (!batch) {
    return (
      <div>
        <h2 className="text-base font-medium">{es.upload.batch.notFoundTitle}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{es.upload.batch.notFoundBody}</p>
        <Button asChild variant="outline" className="mt-4">
          <Link href="/carga">{es.upload.batch.uploadMore}</Link>
        </Button>
      </div>
    );
  }
  return <BatchPanel batch={batch} thresholds={settings.confidence} />;
}
