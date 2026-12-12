import Link from "next/link";
import { Button } from "@/components/ui/button";
import { es } from "@/i18n/es";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="max-w-sm text-center">
        <h1 className="text-lg font-semibold">{es.errors.notFoundTitle}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{es.errors.notFoundBody}</p>
        <Button asChild variant="outline" className="mt-5">
          <Link href="/inicio">{es.errors.backHome}</Link>
        </Button>
      </div>
    </main>
  );
}
