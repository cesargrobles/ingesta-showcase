"use client";

import { Suspense, useActionState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { es } from "@/i18n/es";
import { signIn, type SignInState } from "@/lib/auth/actions";

const initialState: SignInState = { error: null };

export function LoginForm() {
  const [state, formAction, pending] = useActionState(signIn, initialState);

  return (
    <form action={formAction} className="space-y-4">
      {/* Only this hidden field depends on the URL, so only it waits for it;
          the visible form is part of the static HTML. */}
      <Suspense fallback={null}>
        <NextPathField />
      </Suspense>
      <div className="space-y-1.5">
        <Label htmlFor="email">{es.auth.email}</Label>
        <Input id="email" name="email" type="email" autoComplete="username" required autoFocus />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="password">{es.auth.password}</Label>
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </div>
      <p role="alert" aria-live="polite" className="min-h-5 text-sm text-destructive">
        {state.error}
      </p>
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? es.auth.submitting : es.auth.submit}
      </Button>
    </form>
  );
}

/** Carries the page the user wanted (?next=) through sign-in. The server validates it. */
function NextPathField() {
  const next = useSearchParams().get("next") ?? "";
  return <input type="hidden" name="next" value={next} />;
}
