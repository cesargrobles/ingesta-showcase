"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { HouseIcon, SettingsIcon, UploadIcon, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { es } from "@/i18n/es";

const ITEMS: ReadonlyArray<{ href: string; label: string; icon: LucideIcon }> = [
  { href: "/inicio", label: es.nav.home, icon: HouseIcon },
  { href: "/carga", label: es.nav.upload, icon: UploadIcon },
  { href: "/ajustes", label: es.nav.settings, icon: SettingsIcon },
];

export function NavLinks() {
  const pathname = usePathname();

  return (
    <nav aria-label={es.nav.label} className="flex flex-col gap-0.5 px-2">
      {ITEMS.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            title={label}
            className={cn(
              "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors group-has-[[data-review]]/shell:justify-center group-has-[[data-review]]/shell:py-2",
              "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              active
                ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            <span className="group-has-[[data-review]]/shell:sr-only">{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
