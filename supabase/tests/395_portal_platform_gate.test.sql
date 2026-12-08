-- SEC-PORTAL-01: the customer portal is closed at the database unless the platform switch is on, even
-- for a business that enabled its portal, so registration cannot be probed through the Data API.
begin;
create extension if not exists pgtap with schema extensions;
select plan(4);

insert into public.tenants (id, slug, name, industry, status) values
  ('a3950000-0000-0000-0000-00000000000a', 'portal-gate', 'Portal gate clinic', 'Dental Clinic', 'active');
insert into public.portal_settings (tenant_id, enabled) values ('a3950000-0000-0000-0000-00000000000a', true);

select is((select value from private.app_settings where key = 'customer_portal_enabled'), 'true'::jsonb,
  'local and CI databases are seeded with the portal on (hosted projects keep the migration default: off)');

update private.app_settings set value = 'false'::jsonb where key = 'customer_portal_enabled';
set local role anon;
select is((select count(*)::int from public.portal_business('portal-gate')), 0,
  'with the platform switch off, an enabled business portal is not reachable');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
select throws_ok($$select public.portal_register('portal-gate', 'Probe Person', '+923001234567')$$, '42501', 'forbidden',
  'registration is refused before any customer lookup');
reset role;

update private.app_settings set value = 'true'::jsonb where key = 'customer_portal_enabled';
set local role anon;
select is((select count(*)::int from public.portal_business('portal-gate')), 1,
  'with the switch on, the business portal is reachable');
reset role;

select * from finish();
rollback;
