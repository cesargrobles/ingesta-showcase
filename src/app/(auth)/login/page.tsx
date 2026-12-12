import type { Metadata } from "next";
import { es } from "@/i18n/es";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: es.auth.title };

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-muted/40 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{es.app.company}</p>
          <h1 className="text-2xl font-semibold tracking-tight">{es.app.name}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{es.app.tagline}</p>
        </div>
        <div className="rounded-lg border bg-card p-6 shadow-xs">
          <h2 className="mb-4 text-base font-medium">{es.auth.title}</h2>
          <LoginForm />
        </div>
        <p className="mt-4 text-xs text-muted-foreground">{es.auth.inviteOnly}</p>
      </div>
    </main>
  );
}
