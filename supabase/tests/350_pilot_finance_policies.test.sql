-- D-16 (a) cancelling/no-show voids unpaid invoices only; (c) cash reconciliation includes package cash.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (id, email, aud, role) values
  ('a3500000-0000-0000-0000-000000000001', 'admin@finpolicy.local', 'authenticated', 'authenticated');
insert into public.tenants (id, slug, name, industry, status) values
  ('a3500000-0000-0000-0000-00000000000a', 'finpolicy', 'Finance policy', 'Salon', 'active');
insert into public.branches (id, tenant_id, name, city, status) values
  ('a3500000-0000-0000-0000-0000000000b1', 'a3500000-0000-0000-0000-00000000000a', 'Main', 'Lahore', 'active');
insert into public.memberships (id, tenant_id, user_id) values
  ('a3500000-0000-0000-0000-0000000000c1', 'a3500000-0000-0000-0000-00000000000a', 'a3500000-0000-0000-0000-000000000001');
insert into public.membership_roles (tenant_id, membership_id, role_id)
select 'a3500000-0000-0000-0000-00000000000a', 'a3500000-0000-0000-0000-0000000000c1', r.id
  from public.roles r where r.tenant_id is null and r.key = 'business_admin';
insert into public.customers (id, tenant_id, full_name, phone_e164) values
  ('a3500000-0000-0000-0000-0000000000d1', 'a3500000-0000-0000-0000-00000000000a', 'Customer', '+923001112223');
insert into public.service_categories (id, tenant_id, name) values
  ('a3500000-0000-0000-0000-0000000000e1', 'a3500000-0000-0000-0000-00000000000a', 'Hair');
insert into public.services (id, tenant_id, category_id, name, duration_minutes, price_paisa) values
  ('a3500000-0000-0000-0000-0000000000e2', 'a3500000-0000-0000-0000-00000000000a', 'a3500000-0000-0000-0000-0000000000e1', 'Cut', 30, 200000);
insert into public.staff_profiles (id, tenant_id, display_name) values
  ('a3500000-0000-0000-0000-0000000000e3', 'a3500000-0000-0000-0000-00000000000a', 'Stylist');

-- Four bookings on separate hours: unpaid->cancel, unpaid->no-show, part-paid->cancel, paid->completed path.
insert into public.appointments (id, tenant_id, branch_id, customer_id, service_id, staff_id,
    starts_at, ends_at, occupied_from, occupied_until, price_paisa)
select ('a3500000-0000-0000-0000-0000000000f' || n)::uuid, 'a3500000-0000-0000-0000-00000000000a',
  'a3500000-0000-0000-0000-0000000000b1', 'a3500000-0000-0000-0000-0000000000d1',
  'a3500000-0000-0000-0000-0000000000e2', 'a3500000-0000-0000-0000-0000000000e3',
  now() + make_interval(days => 1, hours => n), now() + make_interval(days => 1, hours => n, mins => 30),
  now() + make_interval(days => 1, hours => n), now() + make_interval(days => 1, hours => n, mins => 30), 200000
from generate_series(1, 3) n;
-- Booking 2 has already started (a no-show is only allowed after the start).
update public.appointments set starts_at = now() - interval '1 minute', ends_at = now() + interval '29 minutes',
       occupied_from = now() - interval '1 minute', occupied_until = now() + interval '29 minutes'
 where id = 'a3500000-0000-0000-0000-0000000000f2';

create function pg_temp.as_admin() returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', 'a3500000-0000-0000-0000-000000000001',
    'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_admin() to authenticated;
select pg_temp.as_admin();
set local role authenticated;

select lives_ok($$select public.record_appointment_payment('a3500000-0000-0000-0000-0000000000f3', 50000, 'cash', gen_random_uuid(), null)$$,
  'part payment on booking 3');
select lives_ok($$select public.change_appointment_status('a3500000-0000-0000-0000-0000000000f1', 'cancelled', 1)$$, 'cancel unpaid booking 1');
select lives_ok($$select public.change_appointment_status('a3500000-0000-0000-0000-0000000000f2', 'no_show', 1)$$, 'no-show unpaid booking 2');
select lives_ok($$select public.change_appointment_status('a3500000-0000-0000-0000-0000000000f3', 'cancelled', 1)$$, 'cancel part-paid booking 3');
reset role;

select is((select status from public.invoices where appointment_id = 'a3500000-0000-0000-0000-0000000000f1'), 'void',
  'D-16a: cancelling an unpaid booking voids its invoice');
select is((select status from public.invoices where appointment_id = 'a3500000-0000-0000-0000-0000000000f2'), 'void',
  'D-16a: a no-show on an unpaid booking voids its invoice');
select is((select status from public.invoices where appointment_id = 'a3500000-0000-0000-0000-0000000000f3'), 'partial',
  'D-16a: a part-paid invoice is kept; money is returned only through an explicit refund');

-- (c) A cash package sale and a refund of a cash package sale count in the drawer.
insert into public.package_plans (id, tenant_id, name, kind, service_ids, sessions, validity_days, price_paisa)
values ('a3500000-0000-0000-0000-000000000a01', 'a3500000-0000-0000-0000-00000000000a', 'Cut x3', 'package',
  array['a3500000-0000-0000-0000-0000000000e2']::uuid[], 3, 90, 500000);
insert into public.package_purchases (id, tenant_id, branch_id, customer_id, plan_id, plan_name, kind, service_ids,
  sessions_total, sessions_remaining, starts_on, expires_on, price_paisa, method, reference, sold_by, created_at)
values
  ('a3500000-0000-0000-0000-000000000a02', 'a3500000-0000-0000-0000-00000000000a', 'a3500000-0000-0000-0000-0000000000b1',
   'a3500000-0000-0000-0000-0000000000d1', 'a3500000-0000-0000-0000-000000000a01', 'Cut x3', 'package',
   array['a3500000-0000-0000-0000-0000000000e2']::uuid[], 3, 3, current_date, current_date + 90, 500000, 'cash', '',
   'a3500000-0000-0000-0000-000000000001', ((now() at time zone 'Asia/Karachi')::date - 1)::timestamp at time zone 'Asia/Karachi' + interval '10 hours'),
  ('a3500000-0000-0000-0000-000000000a03', 'a3500000-0000-0000-0000-00000000000a', 'a3500000-0000-0000-0000-0000000000b1',
   'a3500000-0000-0000-0000-0000000000d1', 'a3500000-0000-0000-0000-000000000a01', 'Cut x3', 'package',
   array['a3500000-0000-0000-0000-0000000000e2']::uuid[], 3, 3, current_date, current_date + 90, 700000, 'card', '',
   'a3500000-0000-0000-0000-000000000001', ((now() at time zone 'Asia/Karachi')::date - 1)::timestamp at time zone 'Asia/Karachi' + interval '11 hours');
insert into public.package_refunds (tenant_id, branch_id, purchase_id, amount_paisa, reason, authorized_by, created_at)
values ('a3500000-0000-0000-0000-00000000000a', 'a3500000-0000-0000-0000-0000000000b1', 'a3500000-0000-0000-0000-000000000a02',
  100000, 'test', 'a3500000-0000-0000-0000-000000000001', ((now() at time zone 'Asia/Karachi')::date - 1)::timestamp at time zone 'Asia/Karachi' + interval '12 hours');

select pg_temp.as_admin();
set local role authenticated;
select is((select cash_in_paisa - cash_out_paisa from public.finance_summary('a3500000-0000-0000-0000-00000000000a',
    ((now() at time zone 'Asia/Karachi')::date - 1), ((now() at time zone 'Asia/Karachi')::date - 1))),
  400000::bigint, 'D-16c: finance summary cash = cash package sale 5,000 minus its refund 1,000 (card sale excluded)');
select lives_ok($$select public.close_cash_day('a3500000-0000-0000-0000-00000000000a', 'a3500000-0000-0000-0000-0000000000b1',
    (now() at time zone 'Asia/Karachi')::date - 1, 0, 400000, 'ok')$$, 'close the day with the counted drawer');
reset role;
select is((select array[received_paisa, refunded_paisa] from public.cash_reconciliations
            where tenant_id = 'a3500000-0000-0000-0000-00000000000a'), array[500000, 100000]::bigint[],
  'D-16c: the closed day records package cash in and out');

select * from finish();
rollback;
