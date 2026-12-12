-- Ingesta: what the job pipeline (stage 0 + extraction) needs on top of the
-- core schema.

-- ---------------------------------------------------------------------------
-- Stage 0 results
-- ---------------------------------------------------------------------------

alter table public.document_pages
  -- Empty page (for example a blank back side). Kept for display, never extracted.
  add column blank boolean not null default false,
  -- The orientation could not be established, so the page was stored as scanned.
  add column rotation_uncertain boolean not null default false;

-- How stage 0 analysed the file: analyzer profile, model, prompt version,
-- tokens, cost and latency. Metadata only, never document content.
alter table public.documents
  add column preprocess_meta jsonb;

-- Summary confidence of one extractor run (0–1), so runs can be compared.
alter table public.extractions
  add column overall_confidence numeric(4, 3) check (overall_confidence between 0 and 1);

-- Splitting a file is idempotent: one child per page range of a parent.
create unique index documents_child_range_idx
  on public.documents (parent_document_id, source_page_start)
  where parent_document_id is not null;

-- ---------------------------------------------------------------------------
-- Job queue: finishing, failing and keeping a claimed job
-- ---------------------------------------------------------------------------

-- All three only act on a job that is still running under the calling worker,
-- so a worker that lost its lease cannot overwrite the worker that took over.

-- Marks a job as done. Returns false when the job is no longer this worker's.
create function public.complete_job(p_job_id uuid, p_worker_id text)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.jobs j
  set status = 'succeeded',
      finished_at = now(),
      locked_by = null,
      locked_at = null,
      lease_expires_at = null
  where j.id = p_job_id
    and j.status = 'running'
    and j.locked_by = p_worker_id;
  return found;
end;
$$;

-- Records a failure. With p_retry and attempts left, the job goes back to
-- pending and runs again after p_delay_seconds; otherwise it is dead. Returns
-- the job so the worker can see which of the two happened. p_error must never
-- contain document content.
create function public.fail_job(
  p_job_id uuid,
  p_worker_id text,
  p_error text,
  p_retry boolean,
  p_delay_seconds integer default 60
)
returns setof public.jobs
language plpgsql
set search_path = ''
as $$
begin
  return query
  update public.jobs j
  set status = case when p_retry and j.attempts < j.max_attempts then 'pending' else 'dead' end,
      run_after = case
        when p_retry and j.attempts < j.max_attempts then now() + make_interval(secs => greatest(p_delay_seconds, 0))
        else j.run_after
      end,
      finished_at = case when p_retry and j.attempts < j.max_attempts then null else now() end,
      last_error = left(p_error, 500),
      locked_by = null,
      locked_at = null,
      lease_expires_at = null
  where j.id = p_job_id
    and j.status = 'running'
    and j.locked_by = p_worker_id
  returning j.*;
end;
$$;

-- Heartbeat for long jobs. Returns false when the job is no longer this worker's.
create function public.extend_job_lease(p_job_id uuid, p_worker_id text, p_lease_seconds integer default 600)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.jobs j
  set lease_expires_at = now() + make_interval(secs => p_lease_seconds)
  where j.id = p_job_id
    and j.status = 'running'
    and j.locked_by = p_worker_id;
  return found;
end;
$$;

revoke all on function public.complete_job(uuid, text) from public, anon, authenticated;
revoke all on function public.fail_job(uuid, text, text, boolean, integer) from public, anon, authenticated;
revoke all on function public.extend_job_lease(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.complete_job(uuid, text) to service_role;
grant execute on function public.fail_job(uuid, text, text, boolean, integer) to service_role;
grant execute on function public.extend_job_lease(uuid, text, integer) to service_role;
