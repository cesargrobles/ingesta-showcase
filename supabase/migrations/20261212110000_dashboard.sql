-- Ingesta: figures for the Inicio dashboard in one round trip.

-- Runs with the caller's rights (security invoker), so row level security
-- applies: a signed-in, active user gets the figures; anyone else gets zeros.
-- The caller passes the start of today, of this week and of this month in the
-- office's time zone, so the database does not need to know it.
create function public.dashboard_stats(p_today timestamptz, p_week timestamptz, p_month timestamptz)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'by_status', coalesce(
      (select jsonb_object_agg(s.status, s.n)
       from (select d.status, count(*) as n from public.documents d group by d.status) s),
      '{}'::jsonb
    ),
    -- "Processed" means an extraction finished for the document.
    'processed_today', (select count(distinct e.document_id) from public.extractions e where e.created_at >= p_today),
    'processed_week', (select count(distinct e.document_id) from public.extractions e where e.created_at >= p_week),
    'average_confidence', (
      select round(avg(d.overall_confidence), 3)
      from public.documents d
      where d.overall_confidence is not null
        and d.status in ('extracted', 'in_review', 'validated', 'exported')
    ),
    -- Estimated spend this month, per currency: extractions plus stage 0 analysis.
    'costs_month', coalesce(
      (select jsonb_agg(jsonb_build_object('currency', c.currency, 'amount', c.amount::text) order by c.currency)
       from (
         select x.currency, sum(x.amount) as amount
         from (
           select coalesce(e.cost_currency, 'USD') as currency, e.estimated_cost as amount
           from public.extractions e
           where e.created_at >= p_month and e.estimated_cost is not null
           union all
           select coalesce(d.preprocess_meta ->> 'costCurrency', 'USD'), (d.preprocess_meta ->> 'estimatedCost')::numeric
           from public.documents d
           where d.created_at >= p_month and d.preprocess_meta ->> 'estimatedCost' is not null
         ) x
         group by x.currency
       ) c),
      '[]'::jsonb
    )
  );
$$;

revoke all on function public.dashboard_stats(timestamptz, timestamptz, timestamptz) from public, anon;
grant execute on function public.dashboard_stats(timestamptz, timestamptz, timestamptz) to authenticated, service_role;
