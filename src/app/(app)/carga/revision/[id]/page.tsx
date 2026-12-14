import type { Metadata } from "next";
import Link from "next/link";
import { LiveRefresh } from "@/components/documents/live-refresh";
import { ReviewWorkspace } from "@/components/review/review-workspace";
import { Button } from "@/components/ui/button";
import { es } from "@/i18n/es";
import { getCurrentUser } from "@/lib/auth/session";
import { IN_PROGRESS_STATUSES } from "@/lib/domain/status";
import { getReviewView } from "@/lib/review/queries";

export const metadata: Metadata = { title: es.review.title };
/** Re-extracting or retrying a document starts the worker after the response. */
export const maxDuration = 300;

/**
 * The review view: the original document on one side and the extracted data
 * on the other, for a person to check, correct and validate.
 */
export default async function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  const { id } = await params;
  const view = await getReviewView(id);

  if (!view) {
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

  const { document, extraction } = view;
  const editable = document.status === "extracted" || document.status === "in_review";
  return (
    <>
      <LiveRefresh batchId={document.batchId ?? undefined} poll={IN_PROGRESS_STATUSES.includes(document.status)} />
      {/*
        The screen keeps what the reviewer is typing in its own state, so it is
        rebuilt only when what it edits changes: another document, another
        extraction, or the document becoming (or ceasing to be) editable.
      */}
      <ReviewWorkspace key={`${document.id}:${extraction?.id ?? "none"}:${editable ? "edit" : document.status}`} view={view} isAdmin={user.role === "admin"} />
    </>
  );
}
