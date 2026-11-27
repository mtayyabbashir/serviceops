-- Staging-only demo provisioning remains disabled for all new databases.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);
select has_function('public','platform_assign_demo_user',
  array['uuid','text','text','text'],'Test-account role assignment RPC installed');
select ok(not has_function_privilege('anon',
 'public.platform_assign_demo_user(uuid,text,text,text)','EXECUTE'),
 'Anonymous users cannot assign demo accounts');
select ok(has_function_privilege('authenticated',
 'public.platform_assign_demo_user(uuid,text,text,text)','EXECUTE'),
 'Authenticated users are constrained by the RPC AAL2 platform check');
select is((select value::text from private.app_settings where key='demo_provisioning_enabled'),
 'false','Demo provisioning is disabled by default');
set local role authenticated;
select throws_ok($$select public.platform_assign_demo_user(
 '11111111-1111-4111-8111-111111111111'::uuid,'elmwood-dental','business_admin',null)$$,
 'P0001','forbidden','Ordinary authenticated users cannot grant demo roles');
reset role;
select ok((select count(*)=6 from public.roles where tenant_id is null and status='active'),
 'Six built-in business role templates remain available');
select * from finish();
rollback;
