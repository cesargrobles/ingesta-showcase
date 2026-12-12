"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { es } from "@/i18n/es";

export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    // Server errors reach the browser as a digest only, never as content.
    console.error(error);
  }, [error]);

  return (
    <div className="p-6">
      <div role="alert" className="max-w-md rounded-lg border p-5">
        <h1 className="text-sm font-semibold">{es.errors.title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{es.errors.body}</p>
        <Button variant="outline" size="sm" className="mt-4" onClick={() => retry()}>
          {es.common.retry}
        </Button>
      </div>
    </div>
  );
}
