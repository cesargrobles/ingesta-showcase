-- Ingesta core schema.
--
-- Conventions
--   * Identifiers and stored values are in English; the UI maps them to Spanish.
--   * Enumerations are text + CHECK (not Postgres enums) so that adding a value
--     is a one-line migration.
--   * Money is numeric, never float. Dates are date/timestamptz (ISO).
--   * All writes go through server code using the service role. Signed-in users
--     only get SELECT (see the RLS migration). This keeps the status state
--     machine and the audit log enforced in exactly one place (the server).

create schema if not exists private;
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text,
  role text not null default 'operator' check (role in ('admin', 'operator')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function private.set_updated_at();

-- Every auth user gets a profile. The very first user becomes the administrator;
-- everyone after that is an operator until an administrator changes the role.
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    coalesce(new.email, ''),
    new.raw_user_meta_data ->> 'full_name',
    case when exists (select 1 from public.profiles) then 'operator' else 'admin' end
  );
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------

-- Single-row table. `data` is validated by the AppSettings Zod schema on every
-- read and write (src/lib/config/settings.ts). API keys never live here: an
-- extractor profile only stores the NAME of the env var that holds its key.
create table public.app_settings (
  id boolean primary key default true check (id),
  data jsonb not null default '{}'::jsonb,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.app_settings (id) values (true);

-- Acme group companies. Used to check the recipient of a document and, above
-- all, to make sure an Acme NIF is never extracted as the supplier.
create table public.company_entities (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  nif text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Batches and documents
-- ---------------------------------------------------------------------------

create table public.batches (
  id uuid primary key default gen_random_uuid(),
  label text,
  file_count integer not null default 0 check (file_count >= 0),
  -- Document type chosen at upload; null means "detect automatically".
  requested_doc_type text check (
    requested_doc_type in ('albaran', 'factura', 'factura_rectificativa', 'pedido', 'presupuesto', 'otro')
  ),
  -- Extractor profile ids chosen for this batch; null means "use the defaults
  -- from settings". A secondary extractor turns on consensus mode.
  primary_extractor text,
  secondary_extractor text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid references public.batches (id) on delete set null,

  -- Lineage. A PDF that holds several albaranes goes to status 'split' and each
  -- albarán becomes a child document covering a page range of the parent file.
  parent_document_id uuid references public.documents (id) on delete cascade,
  source_page_start integer check (source_page_start >= 1),
  source_page_end integer,
  -- A re-scan of a document that was hard to read. Both versions are kept so
  -- the evaluation can compare original vs re-scan.
  rescan_of_document_id uuid references public.documents (id) on delete set null,
  scan_quality text not null default 'original' check (scan_quality in ('original', 'rescan')),

  -- File
  original_filename text not null,
  storage_path text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  page_count integer check (page_count >= 0),
  file_hash text not null,

  -- Classification
  doc_type text check (
    doc_type in ('albaran', 'factura', 'factura_rectificativa', 'pedido', 'presupuesto', 'otro')
  ),
  -- Albarán subtype: A = supplier ERP printout, B = handwritten receipt book,
  -- S = service hired by Acme, C = transport paid by the supplier.
  doc_subtype text check (doc_subtype in ('A', 'B', 'S', 'C')),
  doc_type_confidence numeric(4, 3) check (doc_type_confidence between 0 and 1),
  doc_type_source text check (doc_type_source in ('auto', 'user')),
  requested_doc_type text check (
    requested_doc_type in ('albaran', 'factura', 'factura_rectificativa', 'pedido', 'presupuesto', 'otro')
  ),

  -- Workflow. Allowed transitions are enforced in src/lib/domain/status.ts.
  status text not null default 'uploaded' check (
    status in (
      'uploaded', 'preprocessing', 'illegible', 'split', 'queued', 'extracting',
      'extracted', 'in_review', 'validated', 'exported',
      'enriching', 'enriched', 'loading_erp', 'loaded',
      'failed'
    )
  ),
  current_phase text not null default 'upload' check (
    current_phase in ('upload', 'preprocess', 'extract', 'enrich', 'erp_load')
  ),
  -- Why the document is illegible (shown as "Ilegible – reescanear").
  illegible_reason text,
  -- Failure details. Must never contain document content.
  error_message text,
  failed_stage text check (failed_stage in ('upload', 'preprocess', 'extract', 'enrich', 'erp_load')),

  -- Points at the extraction the reviewer is working on (FK added below).
  current_extraction_id uuid,

  -- Summary copied from the current extraction (plus corrections) so the
  -- dashboard can filter and the duplicate check can use plain indexes.
  supplier_name text,
  supplier_nif text,
  document_number text,
  document_date date,
  order_number text,
  obra text,
  total_amount numeric(14, 2),
  currency text,
  overall_confidence numeric(4, 3) check (overall_confidence between 0 and 1),

  -- Gold set (the review screen doubles as the labelling tool).
  gold_set boolean not null default false,
  gold_split text check (gold_split in ('dev', 'test')),

  -- Review outcome
  validated_by uuid references public.profiles (id) on delete set null,
  validated_at timestamptz,
  validation_override_reason text,

  uploaded_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint documents_subtype_only_for_albaran check (doc_subtype is null or doc_type = 'albaran'),
  constraint documents_split_only_in_gold_set check (gold_split is null or gold_set),
  constraint documents_page_range check (
    (source_page_start is null and source_page_end is null)
    or (parent_document_id is not null and source_page_end >= source_page_start)
  )
);

create trigger documents_set_updated_at
before update on public.documents
for each row execute function private.set_updated_at();

create index documents_created_at_idx on public.documents (created_at desc);
create index documents_status_idx on public.documents (status);
create index documents_batch_idx on public.documents (batch_id);
create index documents_file_hash_idx on public.documents (file_hash);
create index documents_parent_idx on public.documents (parent_document_id) where parent_document_id is not null;
create index documents_duplicate_idx on public.documents (supplier_nif, document_number)
  where supplier_nif is not null and document_number is not null;
create index documents_gold_idx on public.documents (gold_split) where gold_set;
create index documents_filename_trgm_idx on public.documents
  using gin (original_filename extensions.gin_trgm_ops);
create index documents_supplier_trgm_idx on public.documents
  using gin (supplier_name extensions.gin_trgm_ops);

-- One row per page, written by the preprocess stage. The review screen shows
-- these rendered, rotation-corrected images (scans have no usable text layer).
create table public.document_pages (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  page_number integer not null check (page_number >= 1),
  image_path text not null,
  width_px integer not null check (width_px > 0),
  height_px integer not null check (height_px > 0),
  dpi integer not null check (dpi > 0),
  -- Clockwise rotation applied to the scan to make it upright.
  rotation_applied smallint not null default 0 check (rotation_applied in (0, 90, 180, 270)),
  legible boolean,
  legibility_score numeric(4, 3) check (legibility_score between 0 and 1),
  legibility_reason text,
  -- Word boxes from an OCR step or from the extractor, when one provides them:
  -- [{ "text": "...", "x": 0..1, "y": 0..1, "w": 0..1, "h": 0..1 }]. Null means
  -- no boxes exist and the UI falls back to a page-level reference.
  words jsonb,
  created_at timestamptz not null default now(),
  unique (document_id, page_number)
);

-- ---------------------------------------------------------------------------
-- Extractions
-- ---------------------------------------------------------------------------

-- Every extractor run is kept. Re-extraction adds a row with the next version.
--   kind = 'single'    one extractor run
--   kind = 'consensus' merge of two single runs: agreeing fields get high
--                      confidence, differing fields carry both values
create table public.extractions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  version integer not null check (version >= 1),
  kind text not null default 'single' check (kind in ('single', 'consensus')),
  source_extraction_ids uuid[],

  -- What produced it
  extractor_profile text not null,
  extractor_kind text not null,
  provider text,
  model text,
  prompt_version text,
  schema_version text not null,
  input_strategy text,
  data_residency text check (data_residency in ('local', 'eu', 'non_eu')),

  doc_type text not null,
  doc_subtype text check (doc_subtype in ('A', 'B', 'S', 'C')),

  -- raw_output: exactly what the extractor returned. data: normalized and
  -- immutable. reviewed_data: the working copy the reviewer edits.
  raw_output jsonb,
  data jsonb not null,
  reviewed_data jsonb not null,
  validation_results jsonb not null default '[]'::jsonb,
  -- Field-by-field comparison, only for kind = 'consensus'.
  consensus jsonb,

  -- Cost and speed, so extractors can be compared.
  tokens_in integer,
  tokens_out integer,
  pages_processed integer,
  estimated_cost numeric(12, 6),
  cost_currency text,
  latency_ms integer,

  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),

  unique (document_id, version),
  constraint extractions_consensus_sources check (
    (kind = 'single' and source_extraction_ids is null)
    or (kind = 'consensus' and cardinality(source_extraction_ids) >= 2)
  )
);

create index extractions_document_idx on public.extractions (document_id, version desc);

alter table public.documents
  add constraint documents_current_extraction_fk
  foreign key (current_extraction_id) references public.extractions (id) on delete set null;

-- Audit trail of every edit a reviewer makes. Later this is also the dataset
-- for measuring extractor accuracy.
create table public.field_corrections (
  id uuid primary key default gen_random_uuid(),
  extraction_id uuid not null references public.extractions (id) on delete cascade,
  document_id uuid not null references public.documents (id) on delete cascade,
  field_path text not null,
  operation text not null default 'update' check (operation in ('update', 'add_row', 'remove_row')),
  original_value jsonb,
  corrected_value jsonb,
  corrected_by uuid references public.profiles (id) on delete set null,
  corrected_at timestamptz not null default now()
);

create index field_corrections_extraction_idx on public.field_corrections (extraction_id, corrected_at);
create index field_corrections_document_idx on public.field_corrections (document_id);

-- ---------------------------------------------------------------------------
-- Exports
-- ---------------------------------------------------------------------------

create table public.exports (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('document', 'batch', 'gold_set')),
  document_id uuid references public.documents (id) on delete set null,
  batch_id uuid references public.batches (id) on delete set null,
  format text not null,
  options jsonb not null default '{}'::jsonb,
  file_path text not null,
  document_count integer not null default 0,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index exports_document_idx on public.exports (document_id) where document_id is not null;
create index exports_batch_idx on public.exports (batch_id) where batch_id is not null;

-- ---------------------------------------------------------------------------
-- Job queue
-- ---------------------------------------------------------------------------

-- Database-backed queue, one job per document and stage, so a failure never
-- blocks the rest of a batch. Accessed only through the JobQueue interface
-- (src/lib/jobs), which keeps the mechanism swappable.
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  document_id uuid references public.documents (id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'running', 'succeeded', 'dead')),
  priority integer not null default 0,
  attempts integer not null default 0,
  max_attempts integer not null default 3 check (max_attempts >= 1),
  run_after timestamptz not null default now(),
  locked_by text,
  locked_at timestamptz,
  lease_expires_at timestamptz,
  -- Must never contain document content.
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);

create trigger jobs_set_updated_at
before update on public.jobs
for each row execute function private.set_updated_at();

create index jobs_claim_idx on public.jobs (priority desc, run_after, created_at)
  where status in ('pending', 'running');
-- A document can have only one live job per type (no double enqueue).
create unique index jobs_one_live_per_document_idx on public.jobs (document_id, type)
  where status in ('pending', 'running');

-- Claims up to p_limit jobs for a worker. Picks pending jobs that are due and
-- running jobs whose lease expired (their worker died). SKIP LOCKED lets
-- several workers claim at the same time without blocking each other.
create function public.claim_jobs(
  p_worker_id text,
  p_limit integer default 1,
  p_lease_seconds integer default 600,
  p_types text[] default null
)
returns setof public.jobs
language plpgsql
set search_path = ''
as $$
begin
  return query
  update public.jobs j
  set status = 'running',
      locked_by = p_worker_id,
      locked_at = now(),
      lease_expires_at = now() + make_interval(secs => p_lease_seconds),
      attempts = j.attempts + 1
  where j.id in (
    select c.id
    from public.jobs c
    where (
        (c.status = 'pending' and c.run_after <= now())
        or (c.status = 'running' and c.lease_expires_at < now())
      )
      and c.attempts < c.max_attempts
      and (p_types is null or c.type = any (p_types))
    order by c.priority desc, c.run_after, c.created_at
    limit p_limit
    for update skip locked
  )
  returning j.*;
end;
$$;

-- Marks as dead the running jobs that lost their lease and have no attempts
-- left, and returns them so the worker can move their documents to 'failed'.
create function public.reap_dead_jobs()
returns setof public.jobs
language plpgsql
set search_path = ''
as $$
begin
  return query
  update public.jobs j
  set status = 'dead',
      finished_at = now(),
      last_error = coalesce(j.last_error, 'worker lease expired')
  where j.status = 'running'
    and j.lease_expires_at < now()
    and j.attempts >= j.max_attempts
  returning j.*;
end;
$$;

-- ---------------------------------------------------------------------------
-- Audit log
-- ---------------------------------------------------------------------------

-- Who did what and when. `details` holds ids and metadata only, never
-- document content.
create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_log_entity_idx on public.audit_log (entity_type, entity_id, created_at desc);
create index audit_log_created_at_idx on public.audit_log (created_at desc);
