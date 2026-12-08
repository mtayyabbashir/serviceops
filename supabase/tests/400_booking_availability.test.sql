-- FEAT-014 KI-07: free start times for the staff booking form follow the booking rules (hours, roster,
-- buffers, overlapping bookings, resources), stay inside the caller's permissions and match what
-- create_appointment accepts. Synthetic data only.
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

insert into auth.users(id,email,aud,role) values
 ('e4000000-0000-4000-8000-000000000001','admin@av.test','authenticated','authenticated'),
 ('e4000000-0000-4000-8000-000000000002','viewer@av.test','authenticated','authenticated'),
 ('e4000000-0000-4000-8000-000000000003','provider@av.test','authenticated','authenticated'),
 ('e4000000-0000-4000-8000-000000000004','outsider@av.test','authenticated','authenticated');
insert into public.tenants(id,slug,name,industry,status) values
 ('e4010000-0000-4000-8000-000000000001','test-av','Availability','Salon','active');
insert into public.branches(id,tenant_id,name,city,opens_at,closes_at) values
 ('e4020000-0000-4000-8000-000000000001','e4010000-0000-4000-8000-000000000001','Main','Lahore','09:00','20:00');
insert into public.memberships(id,tenant_id,user_id) values
 ('e4030000-0000-4000-8000-000000000001','e4010000-0000-4000-8000-000000000001','e4000000-0000-4000-8000-000000000001'),
 ('e4030000-0000-4000-8000-000000000002','e4010000-0000-4000-8000-000000000001','e4000000-0000-4000-8000-000000000002'),
 ('e4030000-0000-4000-8000-000000000003','e4010000-0000-4000-8000-000000000001','e4000000-0000-4000-8000-000000000003');
insert into public.roles(id,tenant_id,name,scope) values
 ('e40a0000-0000-4000-8000-000000000001','e4010000-0000-4000-8000-000000000001','Viewer','branch');
insert into public.role_permissions(role_id,permission_code) values
 ('e40a0000-0000-4000-8000-000000000001','appointment.view');
insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id)
select 'e4010000-0000-4000-8000-000000000001','e4030000-0000-4000-8000-000000000001',r.id,null
  from public.roles r where r.tenant_id is null and r.key='business_admin';
insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id) values
 ('e4010000-0000-4000-8000-000000000001','e4030000-0000-4000-8000-000000000002','e40a0000-0000-4000-8000-000000000001','e4020000-0000-4000-8000-000000000001');
insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id)
select 'e4010000-0000-4000-8000-000000000001','e4030000-0000-4000-8000-000000000003',r.id,'e4020000-0000-4000-8000-000000000001'
  from public.roles r where r.tenant_id is null and r.key='service_provider';
update private.app_settings set value='false'::jsonb where key='admin_mfa_required';
insert into public.customers(id,tenant_id,full_name,phone_e164) values
 ('e4040000-0000-4000-8000-000000000001','e4010000-0000-4000-8000-000000000001','Availability Customer','+923001114444');
insert into public.service_categories(id,tenant_id,name) values
 ('e4050000-0000-4000-8000-000000000001','e4010000-0000-4000-8000-000000000001','Hair');
-- 30 minutes plus a 15-minute clean-up: each booking occupies 45 minutes.
insert into public.services(id,tenant_id,category_id,name,duration_minutes,buffer_after_minutes,price_paisa) values
 ('e4060000-0000-4000-8000-000000000001','e4010000-0000-4000-8000-000000000001','e4050000-0000-4000-8000-000000000001','Cut',30,15,200000);
insert into public.service_branches(tenant_id,service_id,branch_id) values
 ('e4010000-0000-4000-8000-000000000001','e4060000-0000-4000-8000-000000000001','e4020000-0000-4000-8000-000000000001');
insert into public.staff_profiles(id,tenant_id,display_name,membership_id) values
 ('e4070000-0000-4000-8000-000000000001','e4010000-0000-4000-8000-000000000001','Stylist One',null),
 ('e4070000-0000-4000-8000-000000000002','e4010000-0000-4000-8000-000000000001','Stylist Two',null),
 ('e4070000-0000-4000-8000-000000000003','e4010000-0000-4000-8000-000000000001','Provider Self','e4030000-0000-4000-8000-000000000003');
insert into public.staff_branches(tenant_id,staff_id,branch_id)
select 'e4010000-0000-4000-8000-000000000001',s.id,'e4020000-0000-4000-8000-000000000001'
  from public.staff_profiles s where s.tenant_id='e4010000-0000-4000-8000-000000000001';
-- One works 09:00-12:00, Two 10:00-11:00, Self 09:00-18:00, every day.
insert into public.staff_working_hours(tenant_id,staff_id,branch_id,weekday,starts_at,ends_at)
select 'e4010000-0000-4000-8000-000000000001',s.id,'e4020000-0000-4000-8000-000000000001',d,
       case s.display_name when 'Stylist Two' then '10:00'::time else '09:00'::time end,
       case s.display_name when 'Stylist One' then '12:00'::time when 'Stylist Two' then '11:00'::time else '18:00'::time end
  from public.staff_profiles s cross join generate_series(1,7) d
 where s.tenant_id='e4010000-0000-4000-8000-000000000001';
-- One chair: a booking holding it blocks everyone who needs it.
insert into public.resource_types(id,tenant_id,name) values
 ('e4080000-0000-4000-8000-000000000001','e4010000-0000-4000-8000-000000000001','Chair');
insert into public.resources(id,tenant_id,branch_id,resource_type_id,name,capacity) values
 ('e4090000-0000-4000-8000-000000000001','e4010000-0000-4000-8000-000000000001','e4020000-0000-4000-8000-000000000001','e4080000-0000-4000-8000-000000000001','Chair A',1);
insert into public.service_resource_requirements(tenant_id,service_id,resource_type_id,quantity) values
 ('e4010000-0000-4000-8000-000000000001','e4060000-0000-4000-8000-000000000001','e4080000-0000-4000-8000-000000000001',1);

create function pg_temp.at(p_days int,p_time text) returns timestamptz language sql stable as $$
 select (((now() at time zone 'Asia/Karachi')::date + p_days) + p_time::time) at time zone 'Asia/Karachi';
$$;
create function pg_temp.day(p_days int) returns date language sql stable as $$
 select (now() at time zone 'Asia/Karachi')::date + p_days;
$$;
-- Stylist One is booked tomorrow 10:00-10:30 (occupied to 10:45) on the only chair.
insert into public.appointments(id,tenant_id,branch_id,customer_id,service_id,staff_id,starts_at,ends_at,occupied_from,occupied_until,price_paisa)
values ('e40b0000-0000-4000-8000-000000000001','e4010000-0000-4000-8000-000000000001','e4020000-0000-4000-8000-000000000001',
        'e4040000-0000-4000-8000-000000000001','e4060000-0000-4000-8000-000000000001','e4070000-0000-4000-8000-000000000001',
        pg_temp.at(1,'10:00'), pg_temp.at(1,'10:30'), pg_temp.at(1,'10:00'), pg_temp.at(1,'10:45'), 200000);
insert into public.appointment_resources(tenant_id,appointment_id,resource_id,units) values
 ('e4010000-0000-4000-8000-000000000001','e40b0000-0000-4000-8000-000000000001','e4090000-0000-4000-8000-000000000001',1);

create function pg_temp.as_user(p_sub text) returns void language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub',p_sub,'role','authenticated','aal','aal1')::text,true);
$$;
create function pg_temp.slots(p_staff text, p_day int default 1) returns text[] language sql as $$
 select coalesce(array_agg(to_char(t at time zone 'Asia/Karachi','HH24:MI') order by t), '{}')
   from public.booking_availability('e4010000-0000-4000-8000-000000000001','e4020000-0000-4000-8000-000000000001',
        'e4060000-0000-4000-8000-000000000001', pg_temp.day(p_day), p_staff::uuid) a, unnest(a.starts_at) t;
$$;
grant execute on function pg_temp.at(int,text), pg_temp.day(int), pg_temp.as_user(text), pg_temp.slots(text,int) to authenticated;

select ok(not has_function_privilege('anon','public.booking_availability(uuid,uuid,uuid,date,uuid)','EXECUTE'),
  'anonymous callers cannot read availability');

set local role authenticated;
select pg_temp.as_user('e4000000-0000-4000-8000-000000000001');
select is(pg_temp.slots('e4070000-0000-4000-8000-000000000001'), array['09:00','09:15','10:45','11:00','11:15'],
  'free times follow working hours, the 15-minute clean-up and an existing booking');
select is(pg_temp.slots('e4070000-0000-4000-8000-000000000002'), '{}'::text[],
  'a provider whose window overlaps the only booked chair has no free time');
select is((select count(distinct a.staff_id)::int from public.booking_availability('e4010000-0000-4000-8000-000000000001',
   'e4020000-0000-4000-8000-000000000001','e4060000-0000-4000-8000-000000000001', pg_temp.day(1)) a), 2,
  'without a provider filter every provider with free time is listed');
select is((select count(*)::int from public.booking_availability('e4010000-0000-4000-8000-000000000001',
   'e4020000-0000-4000-8000-000000000001','e4060000-0000-4000-8000-000000000001', pg_temp.day(1)) a), 2,
  'one row per provider with free time (keeps large teams within the API row cap)');
select ok((select bool_and(t >= now()) from public.booking_availability('e4010000-0000-4000-8000-000000000001',
   'e4020000-0000-4000-8000-000000000001','e4060000-0000-4000-8000-000000000001', pg_temp.day(0)) a, unnest(a.starts_at) t) is not false,
  'today lists only times that have not passed');
select throws_ok($$select pg_temp.slots('e4070000-0000-4000-8000-000000000001', -1)$$, 'P0001', 'invalid_start',
  'past days are refused');
select throws_ok($$select * from public.booking_availability('e4010000-0000-4000-8000-000000000001',
   'e4020000-0000-4000-8000-000000000001', gen_random_uuid(), (now() at time zone 'Asia/Karachi')::date + 1)$$,
  'P0001', 'unavailable', 'an unknown service is refused');

-- Every listed time is accepted by create_appointment, and then disappears.
select lives_ok($$select public.create_appointment('e4010000-0000-4000-8000-000000000001','e4020000-0000-4000-8000-000000000001',
   'e4040000-0000-4000-8000-000000000001','e4060000-0000-4000-8000-000000000001','e4070000-0000-4000-8000-000000000001',
   pg_temp.at(1,'10:45'))$$, 'a listed time can be booked');
select is(pg_temp.slots('e4070000-0000-4000-8000-000000000001'), array['09:00','09:15'],
  'the booked time and the times it now overlaps are no longer offered');

-- A provider who sees only their own appointments sees only their own times.
select pg_temp.as_user('e4000000-0000-4000-8000-000000000003');
select is((select array_agg(distinct a.staff_id) from public.booking_availability('e4010000-0000-4000-8000-000000000001',
   'e4020000-0000-4000-8000-000000000001','e4060000-0000-4000-8000-000000000001', pg_temp.day(1)) a),
  array['e4070000-0000-4000-8000-000000000003'::uuid], 'a provider sees only their own free times');
select is(pg_temp.slots('e4070000-0000-4000-8000-000000000001'), '{}'::text[],
  'and cannot probe a colleague''s schedule');

-- Callers without appointment.create at the branch, and outsiders, are refused.
select pg_temp.as_user('e4000000-0000-4000-8000-000000000002');
select throws_ok($$select pg_temp.slots(null)$$, 'P0001', 'forbidden', 'viewing appointments is not enough');
select pg_temp.as_user('e4000000-0000-4000-8000-000000000004');
select throws_ok($$select pg_temp.slots(null)$$, 'P0001', 'forbidden', 'another tenant''s user is refused');
reset role;

select is((select count(*)::int from public.audit_events where action = 'appointment.availability'), 0,
  'reading availability writes no audit event');

select * from finish();
rollback;
