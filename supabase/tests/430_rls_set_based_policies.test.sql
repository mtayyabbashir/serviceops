-- Load check 2026-12-08: RLS policies must not call the per-row permission helpers (each call re-runs the
-- permission query, so large tables slowed to seconds). They use the permitted sets instead, evaluated
-- once per query. Allow and deny behaviour of every rewritten policy is covered by the existing RLS tests;
-- here the shape is pinned and the new set function is checked. Synthetic data.
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

select is(
  (select coalesce(array_agg(c.relname||'.'||p.polname order by 1), '{}')
     from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and (coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''))
          ~ 'private\.has_(branch_)?permission\([a-z_.]+,'
      and not (c.relname = 'notifications' and p.polname = 'notification_read')),
  '{}'::text[], 'no policy evaluates has_permission/has_branch_permission per row (only notification_read, by recipient)');

select ok(pg_get_viewdef('public.finance_transactions'::regclass) !~ 'has_(branch_)?permission\(',
  'finance_transactions checks the permitted set once per query, not per row');
select ok((select prosrc !~ 'has_(branch_)?permission\(' from pg_proc where oid = 'public.finance_summary'::regproc),
  'finance_summary checks the permitted set once per query, not per row');

select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc
            where oid = 'private.tenant_branch_ids_with_permission(text)'::regprocedure),
  'tenant_branch_ids_with_permission is security definer with an empty search_path');
select ok(not has_function_privilege('anon', 'private.tenant_branch_ids_with_permission(text)', 'execute'),
  'anon cannot call tenant_branch_ids_with_permission');

insert into auth.users(id,email,aud,role) values
 ('e4300000-0000-4000-8000-000000000001','mgr@perf430.test','authenticated','authenticated');
insert into public.tenants(id,slug,name,industry,status) values
 ('e4310000-0000-4000-8000-000000000001','test-430a','Set A','Salon','active'),
 ('e4310000-0000-4000-8000-000000000002','test-430b','Set B','Salon','active');
insert into public.branches(id,tenant_id,name,city,opens_at,closes_at) values
 ('e4320000-0000-4000-8000-000000000001','e4310000-0000-4000-8000-000000000001','A1','Lahore','09:00','20:00'),
 ('e4320000-0000-4000-8000-000000000002','e4310000-0000-4000-8000-000000000001','A2','Lahore','09:00','20:00'),
 ('e4320000-0000-4000-8000-000000000003','e4310000-0000-4000-8000-000000000002','B1','Lahore','09:00','20:00');
insert into public.memberships(id,tenant_id,user_id) values
 ('e4330000-0000-4000-8000-000000000001','e4310000-0000-4000-8000-000000000001','e4300000-0000-4000-8000-000000000001');
insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id)
select 'e4310000-0000-4000-8000-000000000001','e4330000-0000-4000-8000-000000000001',r.id,'e4320000-0000-4000-8000-000000000001'
  from public.roles r where r.tenant_id is null and r.key='branch_manager';
update private.app_settings set value='false'::jsonb where key='admin_mfa_required';

select set_config('request.jwt.claims', json_build_object('sub','e4300000-0000-4000-8000-000000000001','role','authenticated')::text, true);
set local role authenticated;
select results_eq(
  $$select tenant_id, branch_id from private.tenant_branch_ids_with_permission('appointment.view')$$,
  $$values ('e4310000-0000-4000-8000-000000000001'::uuid, 'e4320000-0000-4000-8000-000000000001'::uuid)$$,
  'a branch manager gets exactly their own (tenant, branch) pair');
select is((select count(*)::int from private.tenant_branch_ids_with_permission('platform.manage')), 0,
  'no pairs for a permission the user does not hold');
select is((select count(*)::int
   from public.permissions p
   cross join (select t.id tid, b.id bid from public.tenants t cross join public.branches b
                where t.id::text like 'e431%' and b.id::text like 'e432%'
               union all select 'e4310000-0000-4000-8000-000000000001', null
               union all select null, 'e4320000-0000-4000-8000-000000000001') x
  where private.has_branch_permission(x.tid, x.bid, p.code) is distinct from
        coalesce((x.tid, x.bid) in (select * from private.tenant_branch_ids_with_permission(p.code)), false)),
  0, 'set form equals has_branch_permission for every permission, tenant and branch pair (nulls included)');
select is((select count(*)::int
   from public.permissions p
   cross join (select id tid from public.tenants where id::text like 'e431%' union all select null) x
  where private.has_permission(x.tid, p.code) is distinct from
        coalesce(x.tid in (select private.tenant_ids_with_permission(p.code)), false)),
  0, 'set form equals has_permission for every permission and tenant (null included)');
reset role;

select set_config('request.jwt.claims', json_build_object('sub','e4300000-0000-4000-8000-000000000002','role','authenticated')::text, true);
set local role authenticated;
select is((select count(*)::int from private.tenant_branch_ids_with_permission('appointment.view')), 0,
  'a user without a membership gets no pairs');
reset role;
select is((select count(*)::int from private.tenant_branch_ids_with_permission('appointment.view')), 0,
  'no pairs without a signed-in user');

select * from finish();
rollback;
