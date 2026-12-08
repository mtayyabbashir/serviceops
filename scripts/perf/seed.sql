-- Local performance load check: a synthetic tenant of 3 branches, 30 providers, 30,000 customers and
-- ~144,000 appointments over 13 months. LOCAL DATABASE ONLY: it disables triggers while seeding and must
-- never run against a remote project. Run: docker exec -i supabase_db_serviceops psql -U postgres -X -q < scripts/perf/seed.sql
set session_replication_role = replica;
insert into auth.users(id,email,aud,role) values ('f0000000-0000-4000-8000-000000000001','admin@perf.test','authenticated','authenticated') on conflict do nothing;
insert into public.tenants(id,slug,name,industry,status) values ('f0100000-0000-4000-8000-000000000001','perf-large','Perf Large','Salon','active') on conflict do nothing;
insert into public.branches(id,tenant_id,name,city,opens_at,closes_at)
select ('f0200000-0000-4000-8000-00000000000'||b)::uuid, 'f0100000-0000-4000-8000-000000000001','Branch '||b,'Lahore','09:00','21:00' from generate_series(1,3) b on conflict do nothing;
insert into public.memberships(id,tenant_id,user_id) values ('f0300000-0000-4000-8000-000000000001','f0100000-0000-4000-8000-000000000001','f0000000-0000-4000-8000-000000000001') on conflict do nothing;
insert into public.membership_roles(tenant_id,membership_id,role_id,branch_id)
select 'f0100000-0000-4000-8000-000000000001','f0300000-0000-4000-8000-000000000001',r.id,null from public.roles r where r.tenant_id is null and r.key='business_admin' on conflict do nothing;
insert into public.service_categories(id,tenant_id,name) values ('f0400000-0000-4000-8000-000000000001','f0100000-0000-4000-8000-000000000001','Hair') on conflict do nothing;
insert into public.services(id,tenant_id,category_id,name,duration_minutes,price_paisa)
select ('f0500000-0000-4000-8000-0000000000'||lpad(s::text,2,'0'))::uuid,'f0100000-0000-4000-8000-000000000001','f0400000-0000-4000-8000-000000000001','Service '||s,30*(1+s%2),150000 from generate_series(1,20) s on conflict do nothing;
insert into public.staff_profiles(id,tenant_id,display_name)
select ('f0600000-0000-4000-8000-0000000000'||lpad(p::text,2,'0'))::uuid,'f0100000-0000-4000-8000-000000000001','Provider '||p from generate_series(1,30) p on conflict do nothing;
insert into public.staff_branches(tenant_id,staff_id,branch_id)
select 'f0100000-0000-4000-8000-000000000001',('f0600000-0000-4000-8000-0000000000'||lpad(p::text,2,'0'))::uuid,('f0200000-0000-4000-8000-00000000000'||(1+p%3))::uuid from generate_series(1,30) p on conflict do nothing;
insert into public.staff_working_hours(tenant_id,staff_id,branch_id,weekday,starts_at,ends_at)
select 'f0100000-0000-4000-8000-000000000001',('f0600000-0000-4000-8000-0000000000'||lpad(p::text,2,'0'))::uuid,('f0200000-0000-4000-8000-00000000000'||(1+p%3))::uuid,d,'09:00','21:00'
  from generate_series(1,30) p, generate_series(1,7) d on conflict do nothing;
insert into public.customers(id,tenant_id,full_name,phone_e164)
select gen_random_uuid(),'f0100000-0000-4000-8000-000000000001',
       (array['Ayesha','Bilal','Fatima','Hamza','Sana','Usman','Zainab','Ali','Hira','Omar'])[1+c%10]||' '||
       (array['Khan','Malik','Butt','Sheikh','Qureshi','Raza','Chaudhry','Iqbal'])[1+(c/10)%8]||' '||chr(65+c%26)||chr(65+(c/26)%26),
       '+9230'||lpad(c::text,8,'0')
  from generate_series(1,30000) c on conflict do nothing;
-- 12 bookings of 30 min per provider per day (10:00..15:30), 300 days back to 100 days ahead.
with cust as (select id, row_number() over () rn from public.customers where tenant_id='f0100000-0000-4000-8000-000000000001')
insert into public.appointments(id,tenant_id,branch_id,customer_id,service_id,staff_id,starts_at,ends_at,occupied_from,occupied_until,price_paisa,status)
select gen_random_uuid(),'f0100000-0000-4000-8000-000000000001',('f0200000-0000-4000-8000-00000000000'||(1+p%3))::uuid,
       cust.id,'f0500000-0000-4000-8000-000000000002'::uuid,('f0600000-0000-4000-8000-0000000000'||lpad(p::text,2,'0'))::uuid,
       t, t+interval '30 min', t, t+interval '30 min', 150000,
       case when t < now() then (case when k%17=0 then 'cancelled' when k%23=0 then 'no_show' else 'completed' end) else 'confirmed' end
  from generate_series(-300,100) d cross join generate_series(1,30) p cross join generate_series(0,11) k
  cross join lateral (select ((((now() at time zone 'Asia/Karachi')::date + d) + time '10:00' + k*interval '30 min') at time zone 'Asia/Karachi') t) tt
  join cust on cust.rn = 1 + ((d+300)*360 + p*12 + k) % 30000;
-- One invoice per booking: paid for completed, void for cancelled/no-show, open for upcoming.
insert into public.invoices(tenant_id,appointment_id,branch_id,customer_id,total_paisa,paid_paisa,status,created_at)
select a.tenant_id,a.id,a.branch_id,a.customer_id,a.price_paisa,
       case a.status when 'completed' then a.price_paisa else 0 end,
       case a.status when 'completed' then 'paid' when 'confirmed' then 'open' else 'void' end, a.starts_at
  from public.appointments a where a.tenant_id='f0100000-0000-4000-8000-000000000001'
on conflict (appointment_id) do nothing;
insert into public.payment_records(tenant_id,invoice_id,amount_paisa,method,idempotency_key,recorded_by,created_at)
select i.tenant_id,i.id,i.paid_paisa,case when i.created_at::time < '13:00' then 'cash' else 'card' end,gen_random_uuid(),'f0000000-0000-4000-8000-000000000001',i.created_at
  from public.invoices i where i.tenant_id='f0100000-0000-4000-8000-000000000001' and i.paid_paisa>0
   and not exists (select 1 from public.payment_records p where p.invoice_id=i.id);
set session_replication_role = origin;
analyze public.appointments; analyze public.customers; analyze public.invoices; analyze public.payment_records;
select (select count(*) from public.appointments where tenant_id='f0100000-0000-4000-8000-000000000001') appts,
       (select count(*) from public.customers where tenant_id='f0100000-0000-4000-8000-000000000001') customers;
insert into public.service_branches(tenant_id,service_id,branch_id) select 'f0100000-0000-4000-8000-000000000001', s.id, b.id from public.services s, public.branches b where s.tenant_id='f0100000-0000-4000-8000-000000000001' and b.tenant_id=s.tenant_id on conflict do nothing;
