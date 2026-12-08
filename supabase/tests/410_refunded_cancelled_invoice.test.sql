-- KI-06: once every payment on a cancelled or no-show booking has been refunded, its invoice is void
-- (not owed); partly refunded invoices and invoices of active bookings are unchanged. Synthetic data.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

insert into auth.users(id,email,aud,role) values
 ('e4100000-0000-4000-8000-000000000001','admin@ki06.test','authenticated','authenticated');
insert into public.tenants(id,slug,name,industry,status) values
 ('e4110000-0000-4000-8000-000000000001','test-ki06','Refund policy','Salon','active');
insert into public.branches(id,tenant_id,name,city,opens_at,closes_at) values
 ('e4120000-0000-4000-8000-000000000001','e4110000-0000-4000-8000-000000000001','Main','Lahore','00:00','23:59');
insert into public.memberships(id,tenant_id,user_id) values
 ('e4130000-0000-4000-8000-000000000001','e4110000-0000-4000-8000-000000000001','e4100000-0000-4000-8000-000000000001');
insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id)
select 'e4110000-0000-4000-8000-000000000001','e4130000-0000-4000-8000-000000000001',r.id,null
  from public.roles r where r.tenant_id is null and r.key='business_admin';
update private.app_settings set value='false'::jsonb where key='admin_mfa_required';
insert into public.customers(id,tenant_id,full_name,phone_e164) values
 ('e4140000-0000-4000-8000-000000000001','e4110000-0000-4000-8000-000000000001','Refund Customer','+923001116666');
insert into public.service_categories(id,tenant_id,name) values
 ('e4150000-0000-4000-8000-000000000001','e4110000-0000-4000-8000-000000000001','Hair');
insert into public.services(id,tenant_id,category_id,name,duration_minutes,price_paisa) values
 ('e4160000-0000-4000-8000-000000000001','e4110000-0000-4000-8000-000000000001','e4150000-0000-4000-8000-000000000001','Cut',30,200000);
insert into public.staff_profiles(id,tenant_id,display_name) values
 ('e4170000-0000-4000-8000-000000000001','e4110000-0000-4000-8000-000000000001','Stylist');
insert into public.staff_branches(tenant_id,staff_id,branch_id) values
 ('e4110000-0000-4000-8000-000000000001','e4170000-0000-4000-8000-000000000001','e4120000-0000-4000-8000-000000000001');
insert into public.staff_working_hours(tenant_id,staff_id,branch_id,weekday,starts_at,ends_at)
select 'e4110000-0000-4000-8000-000000000001','e4170000-0000-4000-8000-000000000001','e4120000-0000-4000-8000-000000000001',d,'00:00','23:59'
  from generate_series(1,7) d;

-- Three bookings tomorrow (10:00, 11:00, 12:00), each with Rs 2,000 paid in cash.
insert into public.appointments(id,tenant_id,branch_id,customer_id,service_id,staff_id,starts_at,ends_at,occupied_from,occupied_until,price_paisa)
select ('e41a0000-0000-4000-8000-00000000000' || n)::uuid,'e4110000-0000-4000-8000-000000000001','e4120000-0000-4000-8000-000000000001',
       'e4140000-0000-4000-8000-000000000001','e4160000-0000-4000-8000-000000000001','e4170000-0000-4000-8000-000000000001',
       t, t + interval '30 minutes', t, t + interval '30 minutes', 200000
  from (select n, ((((now() at time zone 'Asia/Karachi')::date + 1) + make_time(9 + n, 0, 0)) at time zone 'Asia/Karachi') as t
          from generate_series(1,3) n) x;
insert into public.payment_records(id,tenant_id,invoice_id,amount_paisa,method,idempotency_key,recorded_by)
select ('e41b0000-0000-4000-8000-00000000000' || n)::uuid,'e4110000-0000-4000-8000-000000000001',i.id,200000,'cash',gen_random_uuid(),
       'e4100000-0000-4000-8000-000000000001'
  from generate_series(1,3) n join public.invoices i on i.appointment_id = ('e41a0000-0000-4000-8000-00000000000' || n)::uuid;
update public.invoices set paid_paisa = 200000, status = 'paid'
 where appointment_id in ('e41a0000-0000-4000-8000-000000000001','e41a0000-0000-4000-8000-000000000002','e41a0000-0000-4000-8000-000000000003');
-- 1 is cancelled, 2 is cancelled, 3 stays confirmed.
update public.appointments set status = 'cancelled'
 where id in ('e41a0000-0000-4000-8000-000000000001','e41a0000-0000-4000-8000-000000000002');

create function pg_temp.inv(p_n int) returns text language sql stable security definer as $$
  select status || ':' || paid_paisa from public.invoices where appointment_id = ('e41a0000-0000-4000-8000-00000000000' || p_n)::uuid;
$$;
grant execute on function pg_temp.inv(int) to authenticated;
select is(pg_temp.inv(1), 'paid:200000', 'cancelling a paid booking keeps its invoice and payment (D-16 a)');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub','e4100000-0000-4000-8000-000000000001',
  'role','authenticated','aal','aal2')::text, true);
select lives_ok($$select public.record_payment_refund('e4110000-0000-4000-8000-000000000001',
  'e41b0000-0000-4000-8000-000000000001', 200000, 'Booking cancelled', gen_random_uuid())$$, 'full refund of a cancelled booking');
select is(pg_temp.inv(1), 'void:0', 'a fully refunded invoice of a cancelled booking is void, not owed');
select lives_ok($$select public.record_payment_refund('e4110000-0000-4000-8000-000000000001',
  'e41b0000-0000-4000-8000-000000000002', 50000, 'Cancellation fee kept', gen_random_uuid())$$, 'partial refund');
select is(pg_temp.inv(2), 'partial:150000', 'a partly refunded invoice keeps its paid amount');
select lives_ok($$select public.record_payment_refund('e4110000-0000-4000-8000-000000000001',
  'e41b0000-0000-4000-8000-000000000003', 200000, 'Goodwill refund', gen_random_uuid())$$, 'refund of an active booking');
select is(pg_temp.inv(3), 'open:0', 'a fully refunded invoice of an active booking is open again (still owed)');
reset role;

select * from finish();
rollback;
