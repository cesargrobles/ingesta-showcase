-- Review: saving a reviewer's corrections.
--
-- A save changes three things that must agree: the working copy of the
-- extraction, the audit rows that say what was changed, and the summary
-- columns on the document. save_review writes them in one transaction.

-- Counts saves of the working copy, so two people editing the same extraction
-- cannot silently overwrite each other: a save names the revision it started
-- from and is refused when someone else saved first.
alter table public.extractions
  add column review_revision integer not null default 0 check (review_revision >= 0);

-- Returns the new revision, or null when p_expected_revision is stale (the
-- caller reloads, applies its edits again and retries).
--
-- p_corrections: [{ "field_path", "operation", "original_value", "corrected_value" }]
--   original_value is the value just before this edit, so the rows read as a
--   history; the extractor's own value stays in extractions.data.
-- p_summary: the document's summary columns, recomputed from the working copy.
create function public.save_review(
  p_extraction_id uuid,
  p_expected_revision integer,
  p_reviewed_data jsonb,
  p_validation_results jsonb,
  p_summary jsonb,
  p_corrections jsonb,
  p_actor uuid
)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_document_id uuid;
  v_revision integer;
begin
  update public.extractions e
  set reviewed_data = p_reviewed_data,
      validation_results = p_validation_results,
      review_revision = e.review_revision + 1
  where e.id = p_extraction_id
    and e.review_revision = p_expected_revision
  returning e.document_id, e.review_revision into v_document_id, v_revision;

  if not found then
    return null;
  end if;

  insert into public.field_corrections (
    extraction_id, document_id, field_path, operation, original_value, corrected_value, corrected_by, corrected_at
  )
  select
    p_extraction_id,
    v_document_id,
    c.item ->> 'field_path',
    coalesce(c.item ->> 'operation', 'update'),
    c.item -> 'original_value',
    c.item -> 'corrected_value',
    p_actor,
    -- Keeps the order of edits made in the same save.
    now() + make_interval(secs => c.position * 0.000001)
  from jsonb_array_elements(p_corrections) with ordinality as c (item, position);

  -- Only while this extraction is the one the document shows.
  update public.documents d
  set supplier_name = p_summary ->> 'supplier_name',
      supplier_nif = p_summary ->> 'supplier_nif',
      document_number = p_summary ->> 'document_number',
      document_date = (p_summary ->> 'document_date')::date,
      order_number = p_summary ->> 'order_number',
      obra = p_summary ->> 'obra',
      total_amount = (p_summary ->> 'total_amount')::numeric(14, 2),
      currency = p_summary ->> 'currency',
      overall_confidence = (p_summary ->> 'overall_confidence')::numeric(4, 3),
      doc_subtype = p_summary ->> 'doc_subtype'
  where d.id = v_document_id
    and d.current_extraction_id = p_extraction_id;

  return v_revision;
end;
$$;

revoke all on function public.save_review(uuid, integer, jsonb, jsonb, jsonb, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.save_review(uuid, integer, jsonb, jsonb, jsonb, jsonb, uuid) to service_role;
