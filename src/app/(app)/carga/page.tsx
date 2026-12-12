import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { PhaseStepper } from "@/components/phase-stepper";
import { es } from "@/i18n/es";
import { getCurrentUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: es.upload.title };

export default async function UploadPage() {
  await getCurrentUser();

  return (
    <>
      <PageHeader title={es.upload.title} subtitle={es.upload.subtitle} />
      <div className="space-y-6 p-6">
        <PhaseStepper current="upload" />
        {/* The drop zone and the review view are built in later steps. */}
        <div className="rounded-lg border border-dashed px-6 py-14 text-center">
          <h2 className="text-sm font-medium">{es.upload.notReadyTitle}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{es.upload.notReadyBody}</p>
        </div>
      </div>
    </>
  );
}
