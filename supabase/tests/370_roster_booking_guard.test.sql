-- D-16 (b): leave approval and roster changes may not leave upcoming bookings outside the person's
-- working time. The guard is a deferred constraint trigger; tests force it with SET CONSTRAINTS ALL
-- IMMEDIATE (inside pg_temp.attempt) because a pgTAP transaction never commits.
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

insert into auth.users (id, email, aud, role) values
  ('a3700000-0000-0000-0000-000000000001', 'admin@rosterguard.local', 'authenticated', 'authenticated');
insert into public.tenants (id, slug, name, industry, status) values
  ('a3700000-0000-0000-0000-00000000000a', 'rosterguard', 'Roster guard', 'Salon', 'active');
insert into public.branches (id, tenant_id, name, city, status) values
  ('a3700000-0000-0000-0000-0000000000b1', 'a3700000-0000-0000-0000-00000000000a', 'Main', 'Lahore', 'active');
insert into public.memberships (id, tenant_id, user_id) values
  ('a3700000-0000-0000-0000-0000000000c1', 'a3700000-0000-0000-0000-00000000000a', 'a3700000-0000-0000-0000-000000000001');
insert into public.membership_roles (tenant_id, membership_id, role_id)
select 'a3700000-0000-0000-0000-00000000000a', 'a3700000-0000-0000-0000-0000000000c1', r.id
  from public.roles r where r.tenant_id is null and r.key = 'business_admin';
insert into public.customers (id, tenant_id, full_name, phone_e164) values
  ('a3700000-0000-0000-0000-0000000000d1', 'a3700000-0000-0000-0000-00000000000a', 'Customer', '+923001112224');
insert into public.service_categories (id, tenant_id, name) values
  ('a3700000-0000-0000-0000-0000000000e1', 'a3700000-0000-0000-0000-00000000000a', 'Hair');
insert into public.services (id, tenant_id, category_id, name, duration_minutes, price_paisa) values
  ('a3700000-0000-0000-0000-0000000000e2', 'a3700000-0000-0000-0000-00000000000a', 'a3700000-0000-0000-0000-0000000000e1', 'Cut', 30, 200000);
insert into public.staff_profiles (id, tenant_id, display_name) values
  ('a3700000-0000-0000-0000-0000000000e3', 'a3700000-0000-0000-0000-00000000000a', 'Stylist');
insert into public.staff_branches (tenant_id, staff_id, branch_id) values
  ('a3700000-0000-0000-0000-00000000000a', 'a3700000-0000-0000-0000-0000000000e3', 'a3700000-0000-0000-0000-0000000000b1');

-- Tomorrow (Karachi): booking B1 12:00-12:30 inside working time; legacy booking B0 18:30-19:00 already outside.
create function pg_temp.at(p_days integer, p_time text) returns timestamptz language sql as $$
  select (((now() at time zone 'Asia/Karachi')::date + p_days) + p_time::time) at time zone 'Asia/Karachi';
$$;
create function pg_temp.d(p_days integer) returns date language sql as $$
  select (now() at time zone 'Asia/Karachi')::date + p_days;
$$;
grant execute on function pg_temp.at(integer, text), pg_temp.d(integer) to authenticated;
-- B0 predates the guard: inserted with the booking check switched off, as legacy data would be.
alter table public.appointments disable trigger appointments_roster_check;
insert into public.appointments (id, tenant_id, branch_id, customer_id, service_id, staff_id,
    starts_at, ends_at, occupied_from, occupied_until, price_paisa)
values
  ('a3700000-0000-0000-0000-0000000000f0', 'a3700000-0000-0000-0000-00000000000a', 'a3700000-0000-0000-0000-0000000000b1',
   'a3700000-0000-0000-0000-0000000000d1', 'a3700000-0000-0000-0000-0000000000e2', 'a3700000-0000-0000-0000-0000000000e3',
   pg_temp.at(1, '18:30'), pg_temp.at(1, '19:00'), pg_temp.at(1, '18:30'), pg_temp.at(1, '19:00'), 200000);
alter table public.appointments enable trigger appointments_roster_check;
insert into public.appointments (id, tenant_id, branch_id, customer_id, service_id, staff_id,
    starts_at, ends_at, occupied_from, occupied_until, price_paisa)
values
  ('a3700000-0000-0000-0000-0000000000f1', 'a3700000-0000-0000-0000-00000000000a', 'a3700000-0000-0000-0000-0000000000b1',
   'a3700000-0000-0000-0000-0000000000d1', 'a3700000-0000-0000-0000-0000000000e2', 'a3700000-0000-0000-0000-0000000000e3',
   pg_temp.at(1, '12:00'), pg_temp.at(1, '12:30'), pg_temp.at(1, '12:00'), pg_temp.at(1, '12:30'), 200000);
insert into public.leave_requests (id, tenant_id, staff_id, leave_type, starts_on, ends_on, reason) values
  ('a3700000-0000-0000-0000-0000000000a1', 'a3700000-0000-0000-0000-00000000000a', 'a3700000-0000-0000-0000-0000000000e3',
   'annual', pg_temp.d(1), pg_temp.d(2), 'Family event'),
  ('a3700000-0000-0000-0000-0000000000a2', 'a3700000-0000-0000-0000-00000000000a', 'a3700000-0000-0000-0000-0000000000e3',
   'annual', pg_temp.d(5), pg_temp.d(6), 'Trip');
-- Every day 10:00-18:00.
insert into public.staff_working_hours (tenant_id, staff_id, branch_id, weekday, starts_at, ends_at)
select 'a3700000-0000-0000-0000-00000000000a', 'a3700000-0000-0000-0000-0000000000e3', 'a3700000-0000-0000-0000-0000000000b1', d, '10:00', '18:00'
  from generate_series(1, 7) d;
-- Setup writes are checked here, before the tests (only the legacy booking is outside working time).
set constraints all immediate;
set constraints all deferred;
-- The guard keeps a per-transaction snapshot; a pgTAP run is one transaction, so clear them between steps.
create function pg_temp.reset_guard() returns void language sql as $$
  select set_config('serviceops.rg_' || replace('a3700000-0000-0000-0000-0000000000e3', '-', '') || '_before', '', true),
         set_config('serviceops.rg_' || replace('a3700000-0000-0000-0000-0000000000e3', '-', '') || '_checked', '', true);
$$;
grant execute on function pg_temp.reset_guard() to authenticated;
select pg_temp.reset_guard();

-- Runs p_sql then forces the deferred checks; returns 'ok' or the error key, count and booking times (Karachi).
create function pg_temp.attempt(p_sql text) returns text language plpgsql as $$
declare v_detail text;
begin
  perform pg_temp.reset_guard();
  execute p_sql;
  set constraints all immediate;
  set constraints all deferred;
  perform pg_temp.reset_guard();
  return 'ok';
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  set constraints all deferred;
  return sqlerrm || coalesce(' ' || ((nullif(v_detail, '')::jsonb) ->> 'count') || ' '
           || (select string_agg(to_char(((b ->> 'starts_at')::timestamptz) at time zone 'Asia/Karachi', 'HH24:MI'), ','
                                 order by b ->> 'starts_at')
                 from jsonb_array_elements((nullif(v_detail, '')::jsonb) -> 'bookings') b), '');
end;
$$;
grant execute on function pg_temp.attempt(text) to authenticated;
-- The shape of a refusal's detail: top-level keys and the keys of a listed booking.
create function pg_temp.detail_keys(p_sql text) returns text language plpgsql as $$
declare v_detail jsonb;
begin
  perform pg_temp.reset_guard();
  execute p_sql;
  set constraints all immediate;
  set constraints all deferred;
  return 'no error';
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  set constraints all deferred;
  return (select string_agg(k, ',' order by k desc) from jsonb_object_keys(v_detail) k)
    || '[' || (select string_agg(k, ',' order by k) from jsonb_object_keys(v_detail -> 'bookings' -> 0) k) || ']';
end;
$$;
create function pg_temp.week(p_start text, p_end text) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('weekday', d, 'starts_at', p_start, 'ends_at', p_end)) from generate_series(1, 7) d;
$$;
grant execute on function pg_temp.week(text, text) to authenticated;

select set_config('request.jwt.claims', json_build_object('sub', 'a3700000-0000-0000-0000-000000000001',
  'role', 'authenticated', 'aal', 'aal2')::text, true);
set local role authenticated;

-- Weekly hours
select is(pg_temp.attempt($$select public.save_staff_week('a3700000-0000-0000-0000-0000000000e3',
    'a3700000-0000-0000-0000-0000000000b1', pg_temp.week('13:00', '18:00'))$$),
  'booking_conflict 1 12:00',
  'shortening the week refuses and lists the booking that would fall outside (not the legacy one)');
select is(pg_temp.attempt($$select public.save_staff_week('a3700000-0000-0000-0000-0000000000e3',
    'a3700000-0000-0000-0000-0000000000b1', pg_temp.week('11:00', '18:00'))$$), 'ok',
  'a change that keeps every booking inside working time is saved (a legacy conflict does not block it)');
select is((select starts_at from public.staff_working_hours where staff_id = 'a3700000-0000-0000-0000-0000000000e3' and weekday = 1),
  '11:00'::time, 'the new hours were stored');
select is(pg_temp.attempt($$select public.save_staff_week('a3700000-0000-0000-0000-0000000000e3',
    'a3700000-0000-0000-0000-0000000000b1', '[]'::jsonb)$$),
  'booking_conflict 1 12:00', 'removing all hours is refused while bookings exist');

-- Leave
select is(pg_temp.attempt($$select public.decide_leave('a3700000-0000-0000-0000-0000000000a1', 'approved', null, 1)$$),
  'booking_conflict 1 12:00', 'approving leave over a booking is refused');
select is((select status from public.leave_requests where id = 'a3700000-0000-0000-0000-0000000000a1'), 'pending',
  'and the request stays pending');
select is(pg_temp.attempt($$select public.decide_leave('a3700000-0000-0000-0000-0000000000a1', 'rejected', null, 1)$$), 'ok',
  'rejecting leave is never blocked');
select is(pg_temp.attempt($$select public.decide_leave('a3700000-0000-0000-0000-0000000000a2', 'approved', null, 1)$$), 'ok',
  'leave on days without bookings is approved');

-- Date-specific roster
select is(pg_temp.attempt(format($$select public.save_roster_exception('a3700000-0000-0000-0000-0000000000e3', null, %L,
    'day_off', null, null, null, null, null, null, null)$$, pg_temp.d(1))),
  'booking_conflict 1 12:00', 'a day off over a booking is refused');
select is(pg_temp.attempt(format($$select public.save_roster_exception('a3700000-0000-0000-0000-0000000000e3', null, %L,
    'shift', 'a3700000-0000-0000-0000-0000000000b1', '11:30', '13:00', null, null, null, null)$$, pg_temp.d(1))), 'ok',
  'a shorter shift that still covers the booking is saved');
reset role;

-- Other write paths: deactivating the person or removing their branch.
select is(pg_temp.attempt($$update public.staff_profiles set status = 'inactive' where id = 'a3700000-0000-0000-0000-0000000000e3'$$),
  'booking_conflict 1 12:00', 'deactivating a person with upcoming bookings is refused');
select is(pg_temp.attempt($$delete from public.staff_branches where staff_id = 'a3700000-0000-0000-0000-0000000000e3'$$),
  'booking_conflict 1 12:00', 'removing their branch is refused');
select is(pg_temp.attempt($$update public.branches set status = 'suspended' where id = 'a3700000-0000-0000-0000-0000000000b1'$$),
  'booking_conflict 1 12:00', 'suspending their branch is refused');
select is(pg_temp.detail_keys($$update public.branches set status = 'suspended' where id = 'a3700000-0000-0000-0000-0000000000b1'$$),
  'count,bookings[ends_at,starts_at]', 'the error detail lists times only (no appointment or branch ids)');
-- A booking created against a roster that changed before commit is re-tested at commit.
select is(pg_temp.attempt($$insert into public.appointments (tenant_id, branch_id, customer_id, service_id, staff_id,
    starts_at, ends_at, occupied_from, occupied_until, price_paisa)
  values ('a3700000-0000-0000-0000-00000000000a', 'a3700000-0000-0000-0000-0000000000b1', 'a3700000-0000-0000-0000-0000000000d1',
    'a3700000-0000-0000-0000-0000000000e2', 'a3700000-0000-0000-0000-0000000000e3',
    pg_temp.at(2, '20:00'), pg_temp.at(2, '20:30'), pg_temp.at(2, '20:00'), pg_temp.at(2, '20:30'), 200000)$$),
  'outside_staff_roster', 'a booking outside the committed roster is refused at commit');

-- Cancelled bookings do not hold the roster.
update public.appointments set status = 'cancelled' where id = 'a3700000-0000-0000-0000-0000000000f1';
select is(pg_temp.attempt(format($$delete from public.roster_exceptions where staff_id = 'a3700000-0000-0000-0000-0000000000e3'
    and on_date = %L$$, pg_temp.d(1)) || format($$; select 1$$)), 'ok', 'after the booking is cancelled the roster can change freely');
select is(pg_temp.attempt($$update public.staff_profiles set status = 'inactive' where id = 'a3700000-0000-0000-0000-0000000000e3'$$), 'ok',
  'only the legacy conflict remains, so deactivation is allowed');

select * from finish();
rollback;
