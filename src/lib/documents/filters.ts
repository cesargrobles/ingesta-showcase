/**
 * Filters of the document list, read from the URL. Pure, so the same parsing
 * is used by the page and covered by tests.
 */
import { z } from "zod";
import { DOC_TYPES, type DocType } from "@/lib/domain/document";
import { statusGroupFromSlug, type StatusGroup } from "./status-groups";

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = z.string().trim().min(1).max(100);

const filtersSchema = z.object({
  estado: z.string().max(40).optional().catch(undefined),
  tipo: z.enum(DOC_TYPES).optional().catch(undefined),
  q: text.optional().catch(undefined),
  proveedor: text.optional().catch(undefined),
  desde: isoDay.optional().catch(undefined),
  hasta: isoDay.optional().catch(undefined),
  pagina: z.coerce.number().int().min(1).max(10_000).catch(1),
});

export interface DocumentFilters {
  /** Group of statuses (see status-groups.ts). */
  group?: StatusGroup;
  docType?: DocType;
  /** Free text over file name, supplier and document number. */
  search?: string;
  supplier?: string;
  from?: string;
  to?: string;
  page: number;
}

type SearchParams = Record<string, string | string[] | undefined>;

/** Reads the filters from the URL. Anything invalid is ignored rather than rejected. */
export function parseDocumentFilters(searchParams: SearchParams): DocumentFilters {
  const first = Object.fromEntries(Object.entries(searchParams).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]));
  const parsed = filtersSchema.parse(first);
  return {
    group: statusGroupFromSlug(parsed.estado),
    docType: parsed.tipo,
    search: parsed.q,
    supplier: parsed.proveedor,
    from: parsed.desde,
    to: parsed.hasta,
    page: parsed.pagina,
  };
}
