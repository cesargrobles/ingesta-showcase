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
 *
 * The sidebar narrows to icons while the page shows the review workspace
 * (which marks itself with `data-review`), because that screen needs the width.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="group/shell flex min-h-dvh">
      <aside className="sticky top-0 flex h-dvh w-56 shrink-0 flex-col border-r bg-sidebar group-has-[[data-review]]/shell:w-14">
        <Link href="/inicio" title={es.app.name} className="block px-4 pt-4 pb-5 group-has-[[data-review]]/shell:px-0 group-has-[[data-review]]/shell:text-center">
          <span className="block text-base leading-tight font-semibold tracking-tight group-has-[[data-review]]/shell:hidden">{es.app.name}</span>
          <span className="block text-xs text-muted-foreground group-has-[[data-review]]/shell:hidden">{es.app.company}</span>
          <span aria-hidden className="hidden text-base leading-tight font-semibold group-has-[[data-review]]/shell:block">
            {es.app.name.charAt(0)}
          </span>
        </Link>
        <Suspense fallback={null}>
          <NavLinks />
        </Suspense>
        <div className="mt-auto border-t p-3 group-has-[[data-review]]/shell:px-2">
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
