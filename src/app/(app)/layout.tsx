import { Suspense } from "react";
import Link from "next/link";
import { NavLinks } from "@/components/app-shell/nav-links";
import { UserMenu } from "@/components/app-shell/user-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { es } from "@/i18n/es";

/**
 * Shell for the signed-in area. The shell itself is static; everything that
 * reads the session (the user menu, the pages) streams in behind <Suspense>.
 * Note that this layout is not an access check: every page calls
 * getCurrentUser() itself.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 flex h-dvh w-56 shrink-0 flex-col border-r bg-sidebar">
        <Link href="/inicio" className="block px-4 pt-4 pb-5">
          <span className="block text-base leading-tight font-semibold tracking-tight">{es.app.name}</span>
          <span className="block text-xs text-muted-foreground">{es.app.company}</span>
        </Link>
        <Suspense fallback={null}>
          <NavLinks />
        </Suspense>
        <div className="mt-auto border-t p-3">
          <Suspense fallback={<Skeleton className="h-9 w-full" />}>
            <UserMenu />
          </Suspense>
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
      </main>
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="space-y-4 p-6" aria-busy="true" aria-label={es.common.loading}>
      <Skeleton className="h-7 w-56" />
      <Skeleton className="h-4 w-80" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}
