-- FEAT-003 RPCs: my_workspaces, my_permissions, record_audit_event, rate_limit_count.
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

insert into auth.users (id, email, aud, role) values
  ('b1000000-0000-0000-0000-000000000001', 'rpc.one@test.local', 'authenticated', 'authenticated'),
  ('b1000000-0000-0000-0000-000000000002', 'rpc.two@test.local', 'authenticated', 'authenticated');
insert into public.tenants (id, slug, name, industry, status) values
  ('b2000000-0000-0000-0000-00000000000a', 'rpc-a', 'RPC Tenant A', 'Dental Clinic', 'active'),
  ('b2000000-0000-0000-0000-00000000000b', 'rpc-b', 'RPC Tenant B', 'Salon & Spa', 'active');
insert into public.memberships (id, tenant_id, user_id, status) values
  ('b3000000-0000-0000-0000-000000000001', 'b2000000-0000-0000-0000-00000000000a', 'b1000000-0000-0000-0000-000000000001', 'active'),
  ('b3000000-0000-0000-0000-000000000002', 'b2000000-0000-0000-0000-00000000000b', 'b1000000-0000-0000-0000-000000000001', 'suspended'),
  ('b3000000-0000-0000-0000-000000000003', 'b2000000-0000-0000-0000-00000000000b', 'b1000000-0000-0000-0000-000000000002', 'active');
insert into public.membership_roles (tenant_id, membership_id, role_id)
select m.tenant_id, m.id, r.id from public.memberships m join public.roles r on r.tenant_id is null and r.key = 'business_admin'
 where m.id in ('b3000000-0000-0000-0000-000000000001', 'b3000000-0000-0000-0000-000000000002', 'b3000000-0000-0000-0000-000000000003');

select set_config('request.jwt.claims', '{"sub":"b1000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select is((select array_agg(slug || ':' || membership_status || ':' || can_access order by slug) from public.my_workspaces()),
  array['rpc-a:active:true', 'rpc-b:suspended:false'], 'my_workspaces lists only my memberships, with suspended ones marked unavailable');
select ok((select count(*) from public.my_permissions('b2000000-0000-0000-0000-00000000000a')) > 40, 'my_permissions returns my codes in an active tenant');
select is((select count(*)::int from public.my_permissions('b2000000-0000-0000-0000-00000000000b')), 0, 'my_permissions is empty where my membership is suspended');
select throws_ok($$select public.record_audit_event('auth.login')$$, '42501', null, 'users cannot record audit events');
select throws_ok($$select public.rate_limit_count('x', 60)$$, '42501', null, 'users cannot read rate-limit counters');

select set_config('request.jwt.claims', '{"sub":"b1000000-0000-0000-0000-000000000002","role":"authenticated","aal":"aal1"}', true);
select is((select array_agg(slug order by slug) from public.my_workspaces()), array['rpc-b'], 'another user sees only their own memberships');
select is((select count(*)::int from public.my_permissions('b2000000-0000-0000-0000-00000000000a')), 0, 'my_permissions reveals nothing about tenants I do not belong to');

reset role;
set local role service_role;
select lives_ok($$select public.record_audit_event('auth.login', 'failure', null, null, '{"email_sha256":"abc"}')$$, 'server can record auth events');
select throws_ok($$select public.record_audit_event('user.invite')$$, '22023', null, 'only auth.* events can be recorded through record_audit_event');
select is(public.rate_limit_count('t:none', 60), 0, 'rate_limit_count is 0 for an unused key');
select private.rate_limit_hit('t:count', 9, 60);
select private.rate_limit_hit('t:count', 9, 60);
select is(public.rate_limit_count('t:count', 60), 2, 'rate_limit_count reads the current window');

reset role;
select * from finish();
rollback;
