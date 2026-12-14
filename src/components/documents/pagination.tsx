import Link from "next/link";
import { Button } from "@/components/ui/button";
import { es } from "@/i18n/es";

/** Previous and next links that keep the current filters. */
export function Pagination({
  page,
  pageCount,
  total,
  params,
}: {
  page: number;
  pageCount: number;
  total: number;
  /** Current query string values, without the page. */
  params: Record<string, string | undefined>;
}) {
  const hrefFor = (target: number) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
    if (target > 1) query.set("pagina", String(target));
    const text = query.toString();
    return text ? `/inicio?${text}` : "/inicio";
  };
  const { pagination } = es.documents;

  return (
    <nav aria-label={pagination.label} className="flex items-center justify-between gap-4 px-3 py-3 text-sm text-muted-foreground">
      <p>
        {es.documents.count(total)}
        {pageCount > 1 && <span className="ml-3">{pagination.position(page, pageCount)}</span>}
      </p>
      {pageCount > 1 && (
        <div className="flex gap-2">
          {page > 1 ? (
            <Button asChild variant="outline" size="sm">
              <Link href={hrefFor(page - 1)} rel="prev">{pagination.previous}</Link>
            </Button>
          ) : (
            <Button variant="outline" size="sm" disabled>{pagination.previous}</Button>
          )}
          {page < pageCount ? (
            <Button asChild variant="outline" size="sm">
              <Link href={hrefFor(page + 1)} rel="next">{pagination.next}</Link>
            </Button>
          ) : (
            <Button variant="outline" size="sm" disabled>{pagination.next}</Button>
          )}
        </div>
      )}
    </nav>
  );
}
