import type { Metadata } from "next";
import Link from "next/link";
import { InboxIcon, UploadIcon } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { es } from "@/i18n/es";
import { getCurrentUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: es.home.title };

export default async function HomePage() {
  await getCurrentUser();

  // KPI cards and the documents table arrive with the upload step.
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
      <div className="p-6">
        <div className="flex flex-col items-center rounded-lg border border-dashed px-6 py-14 text-center">
          <InboxIcon className="mb-3 size-8 text-muted-foreground" aria-hidden />
          <h2 className="text-sm font-medium">{es.home.emptyTitle}</h2>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">{es.home.emptyBody}</p>
        </div>
      </div>
    </>
  );
}
