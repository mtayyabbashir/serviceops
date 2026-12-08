-- Times the hot read paths as an authenticated business admin (RLS on) against scripts/perf/seed.sql.
-- LOCAL DATABASE ONLY (turns off admin MFA and clears the test user's rate limits).
-- Run: docker exec -i supabase_db_serviceops psql -U postgres -X -q -tA < scripts/perf/measure.sql
update private.app_settings set value='false'::jsonb where key='admin_mfa_required';
set statement_timeout = '120s';
create or replace function pg_temp.bench(p_label text, p_sql text, n int default 30) returns text language plpgsql as $$
declare j json; t numeric[] := '{}'; rows bigint;
begin
  for i in 1..n+3 loop
    execute 'explain (analyze, format json) ' || p_sql into j;
    if i > 3 then t := t || ((j->0->>'Planning Time')::numeric + (j->0->>'Execution Time')::numeric); end if;
    rows := (j->0->'Plan'->>'Actual Rows')::bigint;
  end loop;
  return format('%-46s rows=%-5s p50=%7s ms  p95=%7s ms  max=%7s ms', p_label, rows,
    round((select percentile_cont(0.5) within group (order by x) from unnest(t) x)::numeric,1),
    round((select percentile_cont(0.95) within group (order by x) from unnest(t) x)::numeric,1),
    round((select max(x) from unnest(t) x),1));
end $$;
grant execute on function pg_temp.bench(text,text,int) to authenticated;
select set_config('request.jwt.claims', json_build_object('sub','f0000000-0000-4000-8000-000000000001','role','authenticated','aal','aal1')::text, false);
set role authenticated;
\set T '''f0100000-0000-4000-8000-000000000001'''
select pg_temp.bench('week booking list (251, 4 joins)', $q$
 select a.id,a.starts_at,a.status,c.full_name,s.name,sp.display_name,b.name from public.appointments a
 left join public.customers c on c.id=a.customer_id left join public.services s on s.id=a.service_id
 left join public.staff_profiles sp on sp.id=a.staff_id left join public.branches b on b.id=a.branch_id
 where a.tenant_id='f0100000-0000-4000-8000-000000000001' and a.starts_at >= now() and a.starts_at < now()+interval '7 days'
 order by a.starts_at limit 251 $q$)
union all select pg_temp.bench('front desk day list (one branch)', $q$
 select a.id,a.starts_at,a.status,c.full_name from public.appointments a left join public.customers c on c.id=a.customer_id
 where a.tenant_id='f0100000-0000-4000-8000-000000000001' and a.branch_id='f0200000-0000-4000-8000-000000000001'
   and a.starts_at >= date_trunc('day',now()) and a.starts_at < date_trunc('day',now())+interval '1 day' order by a.starts_at limit 251 $q$)
union all select pg_temp.bench('dashboard: upcoming 7 days count', $q$
 select count(*) from public.appointments where tenant_id='f0100000-0000-4000-8000-000000000001'
   and status in ('confirmed','checked_in','in_service') and starts_at >= now() and starts_at < now()+interval '7 days' $q$)
union all select pg_temp.bench('finance_summary (this month)', $q$
 select * from public.finance_summary('f0100000-0000-4000-8000-000000000001', date_trunc('month', now())::date, now()::date) $q$, 5)
union all select pg_temp.bench('finance_transactions, last 30 days', $q$
 select count(*), sum(amount_paisa) from public.finance_transactions where tenant_id='f0100000-0000-4000-8000-000000000001'
   and created_at >= now() - interval '30 days' $q$, 10)
union all select pg_temp.bench('dashboard: active customers count', $q$
 select count(*) from public.customers where tenant_id='f0100000-0000-4000-8000-000000000001' and status='active' $q$)
union all select pg_temp.bench('customer directory page 1 (no search)', $q$
 select id,full_name,phone_e164, count(*) over () from public.customers where tenant_id='f0100000-0000-4000-8000-000000000001'
 order by created_at desc, id limit 25 $q$)
union all select pg_temp.bench('customer directory search "khan"', $q$
 select id,full_name, count(*) over () from public.customers where tenant_id='f0100000-0000-4000-8000-000000000001'
   and (full_name ilike '%khan%' or email ilike '%khan%') order by created_at desc, id limit 25 $q$)
;
reset role; delete from private.rate_limits where key like '%f0000000-0000-4000-8000-000000000001%'; set role authenticated;
select pg_temp.bench('search_customers rpc (full phone)', $q$
 select * from public.search_customers('f0100000-0000-4000-8000-000000000001','03000012345') $q$, 8)
;
reset role; delete from private.rate_limits where key like '%f0000000-0000-4000-8000-000000000001%'; set role authenticated;
select pg_temp.bench('search_customers rpc (name "ayesha kh")', $q$
 select * from public.search_customers('f0100000-0000-4000-8000-000000000001','ayesha kh') $q$, 8)
;
reset role; delete from private.rate_limits where key like '%f0000000-0000-4000-8000-000000000001%'; set role authenticated;
select pg_temp.bench('booking_availability (10 providers, day+1)', $q$
 select * from public.booking_availability('f0100000-0000-4000-8000-000000000001','f0200000-0000-4000-8000-000000000001',
   'f0500000-0000-4000-8000-000000000002', (now() at time zone 'Asia/Karachi')::date + 1) $q$, 20)
;
reset role; delete from private.rate_limits where key like '%f0000000-0000-4000-8000-000000000001%'; set role authenticated;
select pg_temp.bench('customer history (one customer)', $q$
 select a.id,a.starts_at,a.status from public.appointments a where a.tenant_id='f0100000-0000-4000-8000-000000000001'
   and a.customer_id=(select id from public.customers where tenant_id='f0100000-0000-4000-8000-000000000001' order by id limit 1)
 order by a.starts_at desc limit 50 $q$);
reset role;
