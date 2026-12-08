-- FEAT-014 Stage 8 review hardening: reschedule / reassign, cancel permission, status time guards,
-- undo, staff booking channel and provider self-booking. Synthetic data only.
begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

insert into auth.users(id,email,aud,role) values
 ('b3800000-0000-4000-8000-000000000001','admin@bh.test','authenticated','authenticated'),
 ('b3800000-0000-4000-8000-000000000002','desk@bh.test','authenticated','authenticated'),
 ('b3800000-0000-4000-8000-000000000003','provider@bh.test','authenticated','authenticated');
insert into public.tenants(id,slug,name,industry,status) values
 ('b3810000-0000-4000-8000-000000000001','test-bh','Booking hardening','Salon','active');
insert into public.branches(id,tenant_id,name,city,opens_at,closes_at) values
 ('b3820000-0000-4000-8000-000000000001','b3810000-0000-4000-8000-000000000001','Main','Lahore','00:00','23:59');
insert into public.memberships(id,tenant_id,user_id) values
 ('b3830000-0000-4000-8000-000000000001','b3810000-0000-4000-8000-000000000001','b3800000-0000-4000-8000-000000000001'),
 ('b3830000-0000-4000-8000-000000000002','b3810000-0000-4000-8000-000000000001','b3800000-0000-4000-8000-000000000002'),
 ('b3830000-0000-4000-8000-000000000003','b3810000-0000-4000-8000-000000000001','b3800000-0000-4000-8000-000000000003');
-- A custom "desk" role that may change statuses but not cancel.
insert into public.roles(id,tenant_id,name,scope) values
 ('b38a0000-0000-4000-8000-000000000001','b3810000-0000-4000-8000-000000000001','Desk without cancel','branch');
insert into public.role_permissions(role_id,permission_code) values
 ('b38a0000-0000-4000-8000-000000000001','appointment.view'),
 ('b38a0000-0000-4000-8000-000000000001','appointment.status.update');
insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id)
select 'b3810000-0000-4000-8000-000000000001','b3830000-0000-4000-8000-000000000001',r.id,null
  from public.roles r where r.tenant_id is null and r.key='business_admin';
insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) values
 ('b3810000-0000-4000-8000-000000000001','b3830000-0000-4000-8000-000000000002','b38a0000-0000-4000-8000-000000000001','b3820000-0000-4000-8000-000000000001');
insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id)
select 'b3810000-0000-4000-8000-000000000001','b3830000-0000-4000-8000-000000000003',r.id,'b3820000-0000-4000-8000-000000000001'
  from public.roles r where r.tenant_id is null and r.key='service_provider';
update private.app_settings set value='false'::jsonb where key='admin_mfa_required';
insert into public.customers(id,tenant_id,full_name,phone_e164) values
 ('b3840000-0000-4000-8000-000000000001','b3810000-0000-4000-8000-000000000001','Hardening Customer','+923001118888');
insert into public.service_categories(id,tenant_id,name) values
 ('b3850000-0000-4000-8000-000000000001','b3810000-0000-4000-8000-000000000001','Hair');
insert into public.services(id,tenant_id,category_id,name,duration_minutes,price_paisa) values
 ('b3860000-0000-4000-8000-000000000001','b3810000-0000-4000-8000-000000000001','b3850000-0000-4000-8000-000000000001','Cut',30,200000);
insert into public.service_branches(tenant_id,service_id,branch_id) values
 ('b3810000-0000-4000-8000-000000000001','b3860000-0000-4000-8000-000000000001','b3820000-0000-4000-8000-000000000001');
insert into public.staff_profiles(id,tenant_id,display_name,membership_id) values
 ('b3870000-0000-4000-8000-000000000001','b3810000-0000-4000-8000-000000000001','Stylist One',null),
 ('b3870000-0000-4000-8000-000000000002','b3810000-0000-4000-8000-000000000001','Stylist Two',null),
 ('b3870000-0000-4000-8000-000000000003','b3810000-0000-4000-8000-000000000001','Provider Self','b3830000-0000-4000-8000-000000000003');
insert into public.staff_branches(tenant_id,staff_id,branch_id)
select 'b3810000-0000-4000-8000-000000000001',s.id,'b3820000-0000-4000-8000-000000000001'
  from public.staff_profiles s where s.tenant_id='b3810000-0000-4000-8000-000000000001';
-- Stylists One and Self work 09:00-18:00 every day; Stylist Two only 09:00-12:00.
insert into public.staff_working_hours(tenant_id,staff_id,branch_id,weekday,starts_at,ends_at)
select 'b3810000-0000-4000-8000-000000000001',s.id,'b3820000-0000-4000-8000-000000000001',d,'09:00',
       case when s.display_name='Stylist Two' then '12:00'::time else '18:00'::time end
  from public.staff_profiles s cross join generate_series(1,7) d
 where s.tenant_id='b3810000-0000-4000-8000-000000000001';
insert into public.resource_types(id,tenant_id,name) values
 ('b3880000-0000-4000-8000-000000000001','b3810000-0000-4000-8000-000000000001','Chair');
insert into public.resources(id,tenant_id,branch_id,resource_type_id,name,capacity) values
 ('b3890000-0000-4000-8000-000000000001','b3810000-0000-4000-8000-000000000001','b3820000-0000-4000-8000-000000000001','b3880000-0000-4000-8000-000000000001','Chair A',2);
insert into public.service_resource_requirements(tenant_id,service_id,resource_type_id,quantity) values
 ('b3810000-0000-4000-8000-000000000001','b3860000-0000-4000-8000-000000000001','b3880000-0000-4000-8000-000000000001',1);
-- A booking today that has already started (no roster check: inserted directly).
insert into public.appointments(id,tenant_id,branch_id,customer_id,service_id,staff_id,starts_at,ends_at,occupied_from,occupied_until,price_paisa)
values ('b38b0000-0000-4000-8000-000000000001','b3810000-0000-4000-8000-000000000001','b3820000-0000-4000-8000-000000000001',
        'b3840000-0000-4000-8000-000000000001','b3860000-0000-4000-8000-000000000001','b3870000-0000-4000-8000-000000000002',
        now() - interval '1 second', now() + interval '30 minutes', now() - interval '1 second', now() + interval '30 minutes', 200000);

create function pg_temp.as_user(p_sub text) returns void language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub',p_sub,'role','authenticated','aal','aal1')::text,true);
$$;
create function pg_temp.at(p_days int,p_time text) returns timestamptz language sql stable as $$
 select (((now() at time zone 'Asia/Karachi')::date + p_days) + p_time::time) at time zone 'Asia/Karachi';
$$;
create function pg_temp.ver(p_id uuid) returns int language sql stable security definer as $$
 select version from public.appointments where id=p_id;
$$;
grant execute on function pg_temp.as_user(text),pg_temp.at(int,text),pg_temp.ver(uuid) to authenticated;

select ok(not has_function_privilege('anon','public.reschedule_appointment(uuid,integer,timestamptz,uuid)','EXECUTE'),
  'anonymous cannot reschedule');

set local role authenticated;
select pg_temp.as_user('b3800000-0000-4000-8000-000000000001');
-- Two bookings in two days: B1 Stylist One 10:00, B2 Stylist One 14:00.
create temp table ids(k text primary key, id uuid);
grant all on ids to authenticated;
insert into ids values ('b1',public.create_appointment('b3810000-0000-4000-8000-000000000001','b3820000-0000-4000-8000-000000000001',
  'b3840000-0000-4000-8000-000000000001','b3860000-0000-4000-8000-000000000001','b3870000-0000-4000-8000-000000000001',pg_temp.at(2,'10:00'),'reception',''));
insert into ids values ('b2',public.create_appointment('b3810000-0000-4000-8000-000000000001','b3820000-0000-4000-8000-000000000001',
  'b3840000-0000-4000-8000-000000000001','b3860000-0000-4000-8000-000000000001','b3870000-0000-4000-8000-000000000001',pg_temp.at(2,'14:00'),'reception',''));

-- Reschedule
select is((select (r).starts_at from (select public.reschedule_appointment((select id from ids where k='b1'),1,pg_temp.at(3,'11:00'),
    'b3870000-0000-4000-8000-000000000001') r) x), pg_temp.at(3,'11:00'), 'a booking moves to another day and time');
select is((select (ends_at - starts_at) from public.appointments where id=(select id from ids where k='b1')), interval '30 minutes',
  'the booked duration is kept');
select is(pg_temp.ver((select id from ids where k='b1')), 2, 'the version advances');
select is((select count(*)::int from public.appointment_resources where appointment_id=(select id from ids where k='b1')), 1,
  'the chair is re-allocated for the new time');
select is((select count(*)::int from public.invoices where appointment_id=(select id from ids where k='b1') and status='open'), 1,
  'the booking keeps its open invoice');
select throws_ok(format($$select public.reschedule_appointment(%L,1,%L,'b3870000-0000-4000-8000-000000000001')$$,
    (select id from ids where k='b1'), pg_temp.at(3,'12:00')), 'P0001', 'version_conflict', 'a stale version is refused');
select throws_ok(format($$select public.reschedule_appointment(%L,1,%L,'b3870000-0000-4000-8000-000000000001')$$,
    (select id from ids where k='b2'), pg_temp.at(3,'11:15')), 'P0001', 'staff_conflict', 'moving onto the provider''s other booking is refused');
select throws_ok(format($$select public.reschedule_appointment(%L,1,%L,'b3870000-0000-4000-8000-000000000002')$$,
    (select id from ids where k='b2'), pg_temp.at(2,'14:00')), 'P0001', 'outside_staff_roster',
  'reassigning to a provider who is not working then is refused');
select is((select (r).staff_id from (select public.reschedule_appointment((select id from ids where k='b2'),1,pg_temp.at(2,'10:00'),
    'b3870000-0000-4000-8000-000000000002') r) x), 'b3870000-0000-4000-8000-000000000002'::uuid,
  'a booking is reassigned to another provider who is working');
select throws_ok(format($$select public.reschedule_appointment(%L,%s,%L,'b3870000-0000-4000-8000-000000000001')$$,
    (select id from ids where k='b2'), pg_temp.ver((select id from ids where k='b2')), now() - interval '1 hour'), 'P0001', 'invalid_start',
  'a booking cannot be moved into the past');

-- Status time guards and undo
select throws_ok(format($$select public.change_appointment_status(%L,'checked_in',%s)$$,
    (select id from ids where k='b2'), pg_temp.ver((select id from ids where k='b2'))), 'P0001', 'check_in_not_today',
  'a future booking cannot be checked in');
select throws_ok(format($$select public.change_appointment_status(%L,'no_show',%s)$$,
    (select id from ids where k='b2'), pg_temp.ver((select id from ids where k='b2'))), 'P0001', 'no_show_too_early',
  'a booking cannot be marked no-show before it starts');
select is((select (r).status from (select public.change_appointment_status('b38b0000-0000-4000-8000-000000000001','checked_in',1) r) x),
  'checked_in', 'today''s booking is checked in');
select is((select (r).status from (select public.change_appointment_status('b38b0000-0000-4000-8000-000000000001','confirmed',2) r) x),
  'confirmed', 'a check-in can be undone');
select is((select (r).status from (select public.change_appointment_status('b38b0000-0000-4000-8000-000000000001','no_show',3) r) x),
  'no_show', 'a started booking is marked no-show');
select is((select status from public.invoices where appointment_id='b38b0000-0000-4000-8000-000000000001'), 'void',
  'the no-show voids the unpaid invoice');
select is((select (r).status from (select public.change_appointment_status('b38b0000-0000-4000-8000-000000000001','confirmed',4) r) x),
  'confirmed', 'a no-show is restored on the same day');
select is((select status from public.invoices where appointment_id='b38b0000-0000-4000-8000-000000000001'), 'open',
  'and its invoice is billable again');

-- Cancel needs appointment.cancel
select pg_temp.as_user('b3800000-0000-4000-8000-000000000002');
select throws_ok(format($$select public.change_appointment_status(%L,'cancelled',%s)$$,
    (select id from ids where k='b2'), pg_temp.ver((select id from ids where k='b2'))), 'P0001', 'forbidden',
  'a role without appointment.cancel cannot cancel');
select throws_ok(format($$select public.reschedule_appointment(%L,%s,%L,'b3870000-0000-4000-8000-000000000001')$$,
    (select id from ids where k='b2'), pg_temp.ver((select id from ids where k='b2')), pg_temp.at(4,'10:00')), 'P0001', 'forbidden',
  'a role without appointment.update cannot reschedule');

-- Staff channel and provider self-booking
select pg_temp.as_user('b3800000-0000-4000-8000-000000000001');
select throws_ok($$select public.create_appointment('b3810000-0000-4000-8000-000000000001','b3820000-0000-4000-8000-000000000001',
  'b3840000-0000-4000-8000-000000000001','b3860000-0000-4000-8000-000000000001','b3870000-0000-4000-8000-000000000001',
  pg_temp.at(5,'10:00'),'online','')$$, 'P0001', 'invalid_input', 'staff cannot record a booking as online');
select pg_temp.as_user('b3800000-0000-4000-8000-000000000003');
select throws_ok($$select public.create_appointment('b3810000-0000-4000-8000-000000000001','b3820000-0000-4000-8000-000000000001',
  'b3840000-0000-4000-8000-000000000001','b3860000-0000-4000-8000-000000000001','b3870000-0000-4000-8000-000000000001',
  pg_temp.at(5,'10:00'),'reception','')$$, 'P0001', 'forbidden', 'a provider cannot book a colleague');
select lives_ok($$select public.create_appointment('b3810000-0000-4000-8000-000000000001','b3820000-0000-4000-8000-000000000001',
  'b3840000-0000-4000-8000-000000000001','b3860000-0000-4000-8000-000000000001','b3870000-0000-4000-8000-000000000003',
  pg_temp.at(5,'10:00'),'reception','')$$, 'a provider books themselves');
reset role;
select is((select count(*)::int from public.audit_events where action='appointment.rescheduled'
            and resource_id in (select id::text from ids)), 2, 'each move is audited');

select * from finish();
rollback;
