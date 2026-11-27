-- FEAT-018 platform/owner onboarding security. No real test user account is created.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);
select has_function('public', 'platform_onboard_business',
  array['text','text','text','text','text','text','text','text','text','text'],
  'business onboarding RPC installed');
select ok(not has_function_privilege('anon',
  'public.platform_onboard_business(text,text,text,text,text,text,text,text,text,text)', 'EXECUTE'),
  'anonymous callers cannot start business onboarding');
select ok(has_function_privilege('authenticated',
  'public.platform_onboard_business(text,text,text,text,text,text,text,text,text,text)', 'EXECUTE'),
  'signed-in users may call the RPC, with server-side platform authorization');
select ok((select prosecdef from pg_proc where oid=
  'public.platform_onboard_business(text,text,text,text,text,text,text,text,text,text)'::regprocedure),
  'function runs using the trusted database security boundary');
set local role authenticated;
select throws_ok(
 $$select public.platform_onboard_business(
   'Untrusted Business','untrusted-business','Dental Clinic','starter','Main Branch','Lahore','',
   'test@example.com','Test','Owner')$$,
 'P0001','forbidden','ordinary authenticated users cannot create tenants');
reset role;
select ok(not exists(select 1 from public.tenants where slug='untrusted-business'),
 'denied onboarding has no side effects');
select * from finish();
rollback;
