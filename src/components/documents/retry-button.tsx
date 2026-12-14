"use client";

import { useTransition } from "react";
import { RotateCwIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { es } from "@/i18n/es";
import { retryDocument } from "@/lib/documents/actions";

/** Sends a failed document back to the stage where it failed. */
export function RetryButton({ documentId }: { documentId: string }) {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await retryDocument(documentId);
          if (result.ok) toast.success(es.documents.retried);
          else toast.error(result.error);
        })
      }
    >
      <RotateCwIcon aria-hidden className={pending ? "motion-safe:animate-spin" : undefined} />
      {pending ? es.documents.retrying : es.documents.retry}
    </Button>
  );
}
