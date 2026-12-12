-- Row Level Security and privileges.
--
-- Access model (single shared workspace):
--   * anon:          nothing.
--   * authenticated: SELECT only, and only while their profile is active.
--   * service_role:  everything. Used only by server code (server actions and
--                    the worker) after it has checked who the user is.
--
-- Privileges are granted explicitly instead of relying on project defaults.

-- Helper functions live in `private`, which the Data API does not expose.
create function private.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.active
  );
$$;

create function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.active and p.role = 'admin'
  );
$$;

revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;
revoke all on all functions in schema private from public;
grant execute on function private.is_active_user() to authenticated, service_role;
grant execute on function private.is_admin() to authenticated, service_role;

-- Queue functions are for the worker only.
revoke all on function public.claim_jobs(text, integer, integer, text[]) from public, anon, authenticated;
revoke all on function public.reap_dead_jobs() from public, anon, authenticated;
grant execute on function public.claim_jobs(text, integer, integer, text[]) to service_role;
grant execute on function public.reap_dead_jobs() to service_role;

-- Table privileges
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select on
  public.profiles,
  public.app_settings,
  public.company_entities,
  public.batches,
  public.documents,
  public.document_pages,
  public.extractions,
  public.field_corrections,
  public.exports,
  public.jobs,
  public.audit_log
to authenticated;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- RLS on every table
alter table public.profiles enable row level security;
alter table public.app_settings enable row level security;
alter table public.company_entities enable row level security;
alter table public.batches enable row level security;
alter table public.documents enable row level security;
alter table public.document_pages enable row level security;
alter table public.extractions enable row level security;
alter table public.field_corrections enable row level security;
alter table public.exports enable row level security;
alter table public.jobs enable row level security;
alter table public.audit_log enable row level security;

-- A user can always read their own profile (the app needs it to tell an
-- inactive account apart from a missing one); active users can read all.
create policy "profiles: own row or any active user"
on public.profiles for select to authenticated
using (id = (select auth.uid()) or (select private.is_active_user()));

create policy "app_settings: active users read"
on public.app_settings for select to authenticated
using ((select private.is_active_user()));

create policy "company_entities: active users read"
on public.company_entities for select to authenticated
using ((select private.is_active_user()));

create policy "batches: active users read"
on public.batches for select to authenticated
using ((select private.is_active_user()));

create policy "documents: active users read"
on public.documents for select to authenticated
using ((select private.is_active_user()));

create policy "document_pages: active users read"
on public.document_pages for select to authenticated
using ((select private.is_active_user()));

create policy "extractions: active users read"
on public.extractions for select to authenticated
using ((select private.is_active_user()));

create policy "field_corrections: active users read"
on public.field_corrections for select to authenticated
using ((select private.is_active_user()));

create policy "exports: active users read"
on public.exports for select to authenticated
using ((select private.is_active_user()));

create policy "jobs: active users read"
on public.jobs for select to authenticated
using ((select private.is_active_user()));

create policy "audit_log: admins read"
on public.audit_log for select to authenticated
using ((select private.is_admin()));
