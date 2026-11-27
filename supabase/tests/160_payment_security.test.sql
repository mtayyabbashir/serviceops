-- FEAT-016 initial schema/permission checks. Stateful payment reconciliation tests pending.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);
select has_table('public','invoices','invoice table exists');
select has_table('public','payment_records','immutable payment record table exists');
select col_is_pk('public','invoices','id','invoice key exists');
select col_is_pk('public','payment_records','id','payment key exists');
select ok((select relrowsecurity from pg_class where oid='public.invoices'::regclass),'RLS enabled for invoices');
select ok((select relrowsecurity from pg_class where oid='public.payment_records'::regclass),'RLS enabled for payment records');
select has_function('public','record_appointment_payment',array['uuid','bigint','text','uuid','text'],'audited payment RPC exists');
select is((select count(*)::integer from information_schema.role_table_grants
 where table_schema='public' and table_name='invoices' and grantee='authenticated'
   and privilege_type in ('INSERT','UPDATE','DELETE')),0,'direct invoice writes are forbidden');
select is((select count(*)::integer from information_schema.role_table_grants
 where table_schema='public' and table_name='payment_records' and grantee='authenticated'
   and privilege_type in ('INSERT','UPDATE','DELETE')),0,'direct payment table writes forbidden');
select ok(not has_function_privilege('anon',
 'public.record_appointment_payment(uuid,bigint,text,uuid,text)','EXECUTE'),
 'anonymous cannot record payments');
select ok((select count(*)>0 from pg_constraint
 where conrelid='public.payment_records'::regclass and contype='u'),'payment idempotency unique constraint exists');
select ok((select count(*)>0 from pg_trigger
 where tgrelid='public.appointments'::regclass and tgname='appointment_invoice_created'),
 'invoices are created with appointments');
select * from finish();
rollback;
