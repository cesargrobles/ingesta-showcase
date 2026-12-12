import type { Metadata } from "next";
import { ShieldAlertIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { es } from "@/i18n/es";
import { signOut } from "@/lib/auth/actions";

export const metadata: Metadata = { title: es.auth.denied.title };

/** Shown to a signed-in user whose profile is missing or deactivated. */
export default function AccessDeniedPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-muted/40 px-4">
      <div className="w-full max-w-sm rounded-lg border bg-card p-6 text-center shadow-xs">
        <ShieldAlertIcon className="mx-auto mb-3 size-8 text-muted-foreground" aria-hidden />
        <h1 className="text-lg font-semibold">{es.auth.denied.title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{es.auth.denied.body}</p>
        <form action={signOut} className="mt-5">
          <Button type="submit" variant="outline" className="w-full">
            {es.auth.signOut}
          </Button>
        </form>
      </div>
    </main>
  );
}
