"use client";

import Form from "next/form";
import Link from "next/link";
import { SearchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { es } from "@/i18n/es";
import { DOC_TYPES } from "@/lib/domain/document";
import { STATUS_GROUP_SLUGS, type StatusGroup } from "@/lib/documents/status-groups";

export interface FilterValues {
  search?: string;
  group?: StatusGroup;
  docType?: string;
  supplier?: string;
  from?: string;
  to?: string;
}

const SELECT =
  "h-8 rounded-md border border-input bg-card px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30";
const LABEL = "mb-1 block text-xs text-muted-foreground";

/**
 * Filters of the document list. A plain GET form, so it works from the
 * keyboard and the URL can be shared; selects and dates apply as soon as they
 * change, text fields on Enter.
 */
export function DocumentFilters({ values }: { values: FilterValues }) {
  const { filters } = es.documents;
  const submitOnChange = (event: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) => event.currentTarget.form?.requestSubmit();
  const filtered = Object.values(values).some(Boolean);

  return (
    <Form action="/inicio" aria-label={filters.label} className="flex flex-wrap items-end gap-3">
      <div className="min-w-56 flex-1">
        <label htmlFor="filter-q" className={LABEL}>{filters.search}</label>
        <div className="relative">
          <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input id="filter-q" name="q" type="search" defaultValue={values.search} placeholder={filters.searchPlaceholder} className="h-8 bg-card pl-8" />
        </div>
      </div>
      <div>
        <label htmlFor="filter-status" className={LABEL}>{filters.status}</label>
        <select id="filter-status" name="estado" defaultValue={values.group ? STATUS_GROUP_SLUGS[values.group] : ""} onChange={submitOnChange} className={SELECT}>
          <option value="">{filters.allStatuses}</option>
          {(Object.keys(STATUS_GROUP_SLUGS) as StatusGroup[]).map((group) => (
            <option key={group} value={STATUS_GROUP_SLUGS[group]}>{es.statusGroup[group]}</option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="filter-type" className={LABEL}>{filters.type}</label>
        <select id="filter-type" name="tipo" defaultValue={values.docType ?? ""} onChange={submitOnChange} className={SELECT}>
          <option value="">{filters.allTypes}</option>
          {DOC_TYPES.map((type) => (
            <option key={type} value={type}>{es.docType[type]}</option>
          ))}
        </select>
      </div>
      <div className="w-44">
        <label htmlFor="filter-supplier" className={LABEL}>{filters.supplier}</label>
        <Input id="filter-supplier" name="proveedor" defaultValue={values.supplier} placeholder={filters.supplierPlaceholder} className="h-8 bg-card" />
      </div>
      <div>
        <label htmlFor="filter-from" className={LABEL}>{filters.from}</label>
        <Input id="filter-from" name="desde" type="date" defaultValue={values.from} onChange={submitOnChange} className="h-8 w-36 bg-card" />
      </div>
      <div>
        <label htmlFor="filter-to" className={LABEL}>{filters.to}</label>
        <Input id="filter-to" name="hasta" type="date" defaultValue={values.to} onChange={submitOnChange} className="h-8 w-36 bg-card" />
      </div>
      <Button type="submit" variant="secondary" size="sm">{filters.apply}</Button>
      {filtered && (
        <Button asChild variant="ghost" size="sm">
          <Link href="/inicio">{filters.clear}</Link>
        </Button>
      )}
    </Form>
  );
}
