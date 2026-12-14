import { LogOutIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { es } from "@/i18n/es";
import { signOut } from "@/lib/auth/actions";
import { getCurrentUser } from "@/lib/auth/session";

/** Reads the session, so it must render inside a <Suspense> boundary. */
export async function UserMenu() {
  const user = await getCurrentUser();

  return (
    <div className="flex items-center gap-2 group-has-[[data-review]]/shell:justify-center">
      <div className="min-w-0 flex-1 group-has-[[data-review]]/shell:hidden">
        <p className="truncate text-sm font-medium">{user.fullName ?? user.email}</p>
        <p className="truncate text-xs text-muted-foreground">{es.role[user.role]}</p>
      </div>
      <form action={signOut}>
        <Button type="submit" variant="ghost" size="icon" aria-label={es.auth.signOut} title={es.auth.signOut}>
          <LogOutIcon className="size-4" aria-hidden />
        </Button>
      </form>
    </div>
  );
}
