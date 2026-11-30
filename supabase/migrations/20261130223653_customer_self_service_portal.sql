-- Customer identities never create workforce memberships. Portal is opt-in per tenant.
create table public.portal_settings(
 tenant_id uuid primary key references public.tenants(id), enabled boolean not null default false,
 updated_at timestamptz not null default now()
);
create table public.portal_accounts(
 tenant_id uuid not null references public.tenants(id), user_id uuid not null references auth.users(id),
 customer_id uuid not null, verified_email text not null, created_at timestamptz not null default now(),
 primary key(tenant_id,user_id), unique(tenant_id,customer_id),
 foreign key(tenant_id,customer_id) references public.customers(tenant_id,id)
);
create table public.portal_link_requests(
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
 user_id uuid not null references auth.users(id), name text not null, phone text not null, email text not null,
 status text not null default 'pending' check(status in ('pending','approved','rejected')), created_at timestamptz not null default now(),
 unique(tenant_id,user_id)
);
create table public.portal_requests(
 tenant_id uuid not null references public.tenants(id), user_id uuid not null references auth.users(id),
 request_id uuid not null, payload jsonb not null,result uuid not null, primary key(tenant_id,user_id,request_id)
);
do $$ declare t text; begin
 foreach t in array array['portal_settings','portal_accounts','portal_link_requests','portal_requests'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 end loop;
end $$;
grant select on public.portal_settings,public.portal_link_requests to authenticated;
create policy portal_settings_staff on public.portal_settings for select to authenticated using(private.mfa_satisfied() and private.has_permission(tenant_id,'customer.update'));
create policy portal_links_staff on public.portal_link_requests for select to authenticated using(private.mfa_satisfied() and private.has_permission(tenant_id,'customer.update'));
create function private.portal_owns(p_tenant uuid,p_customer uuid) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and private.mfa_satisfied() and exists(
 select 1 from public.portal_accounts a join auth.users u on u.id=a.user_id and u.email_confirmed_at is not null and lower(u.email)=a.verified_email
 join public.customers c on c.tenant_id=a.tenant_id and c.id=a.customer_id and c.status='active' and lower(c.email::text)=a.verified_email
 join public.portal_settings s on s.tenant_id=a.tenant_id and s.enabled
 join public.tenants t on t.id=a.tenant_id and t.status in ('active','trial')
 where a.tenant_id=p_tenant and a.customer_id=p_customer and a.user_id=auth.uid() and (u.banned_until is null or u.banned_until<=now()));
$$;
revoke all on function private.portal_owns(uuid,uuid) from public,anon,authenticated;
create function public.portal_business(p_slug text) returns table(tenant_id uuid,name text)
 language sql stable security definer set search_path='' as $$
 select t.id,t.name from public.tenants t join public.portal_settings s on s.tenant_id=t.id and s.enabled where t.slug::text=p_slug and t.status in ('active','trial');
$$;
revoke all on function public.portal_business(text) from public,anon,authenticated;
grant execute on function public.portal_business(text) to anon,authenticated;
create function public.portal_admin(p_tenant_id uuid,p_payload jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); op text:=p_payload->>'op'; r public.portal_link_requests%rowtype; c public.customers%rowtype; v uuid;
begin
 if u is null or not private.mfa_satisfied() or private.session_aal() is distinct from 'aal2' or not private.has_permission(p_tenant_id,'customer.update') then raise exception 'forbidden' using errcode='42501'; end if;
 if not private.rate_limit_hit('portal.admin:'||u::text,60,3600) then raise exception 'rate_limited'; end if;
 if op='settings' then
 insert into public.portal_settings(tenant_id,enabled) values(p_tenant_id,(p_payload->>'enabled')::boolean) on conflict(tenant_id) do update set enabled=excluded.enabled,updated_at=now();
 v:=p_tenant_id;
 elsif op in ('approve','reject') then
 select * into r from public.portal_link_requests where tenant_id=p_tenant_id and id=(p_payload->>'requestId')::uuid and status='pending' for update;
 if not found then raise exception 'invalid_request'; end if;
 if op='approve' then
 if p_payload->>'verified' is distinct from 'true' then raise exception 'verify_identity_first'; end if;
 select * into c from public.customers where tenant_id=p_tenant_id and id=(p_payload->>'customerId')::uuid and status='active' and lower(email::text)=r.email and phone_e164=r.phone for update;
 if not found or not exists(select 1 from auth.users where id=r.user_id and email_confirmed_at is not null and lower(email)=r.email) then raise exception 'identity_mismatch'; end if;
 insert into public.portal_accounts(tenant_id,user_id,customer_id,verified_email) values(p_tenant_id,r.user_id,c.id,r.email);
 end if;
 update public.portal_link_requests set status=case when op='approve' then 'approved' else 'rejected' end where id=r.id;
 v:=r.id;
 else raise exception 'invalid_operation'; end if;
 perform private.log_audit_event('portal.admin_changed',p_tenant_id,'portal',v::text,'success',jsonb_build_object('operation',op));
 return v;
end $$;
revoke all on function public.portal_admin(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.portal_admin(uuid,jsonb) to authenticated;
create function public.portal_register(p_slug text,p_name text,p_phone text) returns text language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); t uuid; e text; c uuid;
begin
 select tenant_id into t from public.portal_business(p_slug);
 select lower(email) into e from auth.users where id=u and email_confirmed_at is not null and (banned_until is null or banned_until<=now());
 if t is null or e is null or not private.mfa_satisfied() then raise exception 'forbidden' using errcode='42501'; end if;
 if p_name is null or length(btrim(p_name)) not between 2 and 120 or p_name ~ '[[:cntrl:]]' or private.customer_has_hidden_chars(p_name) or p_phone is null or p_phone !~ '^\+92[1-9][0-9]{8,9}$' then raise exception 'invalid_profile'; end if;
 if not private.rate_limit_hit('portal.register:'||u::text,10,3600) then raise exception 'rate_limited'; end if;
 perform pg_advisory_xact_lock(hashtextextended('portal-register:'||t::text,0));
 if exists(select 1 from public.portal_accounts where tenant_id=t and user_id=u) then return 'registered'; end if;
 -- Never claim existing records automatically (including archived records).
 if exists(select 1 from public.customers where tenant_id=t and (lower(email::text)=e or phone_e164=p_phone)) then
 insert into public.portal_link_requests(tenant_id,user_id,name,phone,email) values(t,u,btrim(p_name),p_phone,e)
 on conflict(tenant_id,user_id) do nothing;
 return 'review_required';
 end if;
 insert into public.customers(tenant_id,full_name,phone_e164,email,created_by) values(t,btrim(p_name),p_phone,e,u) returning id into c;
 insert into public.portal_accounts(tenant_id,user_id,customer_id,verified_email) values(t,u,c,e);
 perform private.log_audit_event('portal.registered',t,'customer',c::text,'success','{}');
 return 'registered';
end $$;
revoke all on function public.portal_register(text,text,text) from public,anon,authenticated;
grant execute on function public.portal_register(text,text,text) to authenticated;
CREATE FUNCTION private.portal_book_core(p_tenant_id uuid, p_branch_id uuid, p_customer_id uuid, p_service_id uuid, p_staff_id uuid, p_starts_at timestamp with time zone, p_source text DEFAULT 'reception'::text, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_s public.services%rowtype;
  v_staff public.staff_profiles%rowtype;
  v_branch public.branches%rowtype;
  v_tenant public.tenants%rowtype;
  v_end timestamptz;
  v_from timestamptz;
  v_until timestamptz;
  v_day date;
  v_id uuid;
  v_requirement record;
  v_resource record;
  v_needed int;
  v_count int;
  v_available int;
  v_capacity int;
  v_is_medical boolean;
begin
  if v_uid is null or not private.mfa_satisfied() or not private.portal_owns(p_tenant_id,p_customer_id) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_starts_at is null or p_starts_at < now() + interval '1 hour'
    or p_starts_at > now() + interval '90 days' then
    raise exception 'invalid_start' using errcode = 'P0001';
  end if;
  if p_source not in ('reception','walk_in','online','mobile') or length(coalesce(p_notes,'')) > 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select * into v_tenant from public.tenants where id = p_tenant_id and status in ('trial','active');
  select * into v_branch from public.branches where id = p_branch_id and tenant_id = p_tenant_id and status = 'active';
  select * into v_s from public.services where id = p_service_id and tenant_id = p_tenant_id and status = 'active';
  select * into v_staff from public.staff_profiles where id = p_staff_id and tenant_id = p_tenant_id and status='active' and bookable;
  if v_tenant.id is null or v_branch.id is null or v_s.id is null or not v_s.online_bookable or v_s.deposit_paisa>0 or v_staff.id is null then
    raise exception 'unavailable' using errcode = 'P0001';
  end if;
  if not exists(select 1 from public.customers c where c.id=p_customer_id and c.tenant_id=p_tenant_id and c.status='active')
    or not exists(select 1 from public.service_branches sb where sb.tenant_id=p_tenant_id and sb.service_id=p_service_id and sb.branch_id=p_branch_id)
    or not exists(select 1 from public.staff_branches sb where sb.tenant_id=p_tenant_id and sb.staff_id=p_staff_id and sb.branch_id=p_branch_id)
    then raise exception 'invalid_assignment' using errcode='P0001';
  end if;
  v_end := p_starts_at + make_interval(mins=>v_s.duration_minutes);
  v_from := p_starts_at - make_interval(mins=>v_s.buffer_before_minutes);
  v_until := v_end + make_interval(mins=>v_s.buffer_after_minutes);
  v_day := (p_starts_at at time zone v_branch.time_zone)::date;
  if (v_from at time zone v_branch.time_zone)::date <> v_day
    or (v_until at time zone v_branch.time_zone)::date <> v_day
    or (v_from at time zone v_branch.time_zone)::time < v_branch.opens_at
    or (v_until at time zone v_branch.time_zone)::time > v_branch.closes_at
    then raise exception 'outside_branch_hours' using errcode='P0001';
  end if;
  if not exists(select 1 from private.staff_working_windows(p_staff_id,v_day) w
                where w.branch_id=p_branch_id and w.starts_at<=v_from and w.ends_at>=v_until)
    then raise exception 'outside_staff_roster' using errcode='P0001';
  end if;

  -- Advisory lock is taken AFTER all pure validation and BEFORE capacity/allocation reads.
  perform pg_advisory_xact_lock(hashtextextended(p_tenant_id::text||'|'||v_day::text,0));
  if exists(select 1 from public.appointments a where a.staff_id=p_staff_id
             and a.status not in ('cancelled','no_show')
             and tstzrange(a.occupied_from,a.occupied_until,'[)') && tstzrange(v_from,v_until,'[)')) then
    raise exception 'staff_conflict' using errcode='P0001';
  end if;
  v_is_medical := lower(v_tenant.industry) in
    ('dental clinic','aesthetic clinic','physiotherapy','medical clinic','diagnostic centre','healthcare');
  if v_is_medical then
    v_capacity := coalesce((v_tenant.settings->>'default_daily_capacity')::int,10);
    if coalesce((v_tenant.settings->>'allow_extended_shifts')::boolean,false)
      then v_capacity := v_capacity + coalesce((v_tenant.settings->>'max_extra_patients')::int,5);
    end if;
    select count(*) into v_count from public.appointments a
     where a.staff_id=p_staff_id and a.status not in ('cancelled','no_show')
       and (a.starts_at at time zone v_branch.time_zone)::date = v_day;
    if v_count >= v_capacity then raise exception 'daily_capacity_reached' using errcode='P0001'; end if;
  end if;
  if not private.rate_limit_hit('appointment.create:'||v_uid::text,120,3600) then
    raise exception 'rate_limited' using errcode='P0001';
  end if;
  insert into public.appointments
    (tenant_id,branch_id,customer_id,service_id,staff_id,starts_at,ends_at,occupied_from,occupied_until,
     price_paisa,status,source,notes,created_by)
    values (p_tenant_id,p_branch_id,p_customer_id,p_service_id,p_staff_id,p_starts_at,v_end,
            v_from,v_until,v_s.price_paisa,'confirmed',p_source,nullif(btrim(p_notes),''),v_uid)
    returning id into v_id;
  -- Resource allocation enforces resource capacity AND required quantity, under the tenant-day lock.
  for v_requirement in
    select resource_type_id,quantity from public.service_resource_requirements
    where tenant_id=p_tenant_id and service_id=p_service_id order by resource_type_id
  loop
    v_needed := v_requirement.quantity;
    for v_resource in
      select id,capacity from public.resources where tenant_id=p_tenant_id
       and branch_id=p_branch_id and resource_type_id=v_requirement.resource_type_id
       and status='active' order by id
    loop
      select coalesce(sum(ar.units),0)::int into v_count from public.appointment_resources ar
        join public.appointments a on a.id=ar.appointment_id
        where ar.resource_id=v_resource.id and a.status not in ('cancelled','no_show')
          and tstzrange(a.occupied_from,a.occupied_until,'[)') && tstzrange(v_from,v_until,'[)');
      v_available := least(v_needed,v_resource.capacity-v_count);
      if v_available > 0 then
        insert into public.appointment_resources(tenant_id,appointment_id,resource_id,units)
          values(p_tenant_id,v_id,v_resource.id,v_available);
        v_needed := v_needed-v_available;
      end if;
      exit when v_needed=0;
    end loop;
    if v_needed>0 then raise exception 'resource_conflict' using errcode='P0001'; end if;
  end loop;
  perform private.log_audit_event('appointment.created',p_tenant_id,'appointment',v_id::text,
        'success',jsonb_build_object('branch_id',p_branch_id,'service_id',p_service_id,'staff_id',p_staff_id));
  return v_id;
end;
$function$
;
revoke all on function private.portal_book_core(uuid,uuid,uuid,uuid,uuid,timestamptz,text,text) from public,anon,authenticated;

create function public.portal_catalog(p_slug text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t uuid;
begin
 select tenant_id into t from public.portal_business(p_slug);
 if t is null then raise exception 'unavailable'; end if;
 return jsonb_build_object('branches',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'timezone',time_zone) order by name),'[]') from public.branches where tenant_id=t and status='active'),
 'services',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'price',s.price_paisa,'duration',s.duration_minutes,'branchId',sb.branch_id) order by s.name),'[]') from public.services s join public.service_branches sb on sb.tenant_id=s.tenant_id and sb.service_id=s.id join public.branches b on b.id=sb.branch_id and b.tenant_id=t and b.status='active' where s.tenant_id=t and s.status='active' and s.online_bookable and s.deposit_paisa=0),
 'staff',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.display_name,'branchId',sb.branch_id) order by s.display_name),'[]') from public.staff_profiles s join public.staff_branches sb on sb.staff_id=s.id and sb.tenant_id=s.tenant_id where s.tenant_id=t and s.status='active' and s.bookable));
end $$;
revoke all on function public.portal_catalog(text) from public,anon,authenticated;
grant execute on function public.portal_catalog(text) to authenticated;
create function public.portal_slots(p_slug text,p_branch_id uuid,p_service_id uuid,p_staff_id uuid,p_day date)
returns table(starts_at timestamptz) language plpgsql security definer set search_path='' as $$
declare t uuid; c uuid; b public.branches%rowtype; s public.services%rowtype; v_t public.tenants%rowtype; cap int;
begin
 select tenant_id into t from public.portal_business(p_slug);
 select customer_id into c from public.portal_accounts where tenant_id=t and user_id=auth.uid();
 if not private.portal_owns(t,c) then raise exception 'forbidden' using errcode='42501'; end if;
 if not private.rate_limit_hit('portal.slots:'||auth.uid()::text,120,3600) then raise exception 'rate_limited'; end if;
 select * into b from public.branches where tenant_id=t and id=p_branch_id and status='active';
 select * into s from public.services where tenant_id=t and id=p_service_id and status='active' and online_bookable and deposit_paisa=0;
 select * into v_t from public.tenants where id=t;
 if b.id is null or s.id is null or p_day is null or p_day<(now() at time zone b.time_zone)::date or p_day>(now() at time zone b.time_zone)::date+90 or not exists(select 1 from public.service_branches where tenant_id=t and branch_id=b.id and service_id=s.id) or not exists(select 1 from public.staff_profiles sp join public.staff_branches sb on sb.tenant_id=sp.tenant_id and sb.staff_id=sp.id where sp.tenant_id=t and sp.id=p_staff_id and sp.bookable and sp.status='active' and sb.branch_id=b.id) then return; end if;
 if lower(v_t.industry) in ('dental clinic','aesthetic clinic','physiotherapy','medical clinic','diagnostic centre','healthcare') then
 cap:=coalesce((v_t.settings->>'default_daily_capacity')::int,10)+case when coalesce((v_t.settings->>'allow_extended_shifts')::boolean,false) then coalesce((v_t.settings->>'max_extra_patients')::int,5) else 0 end;
 if (select count(*) from public.appointments a where a.staff_id=p_staff_id and a.status not in ('cancelled','no_show') and (a.starts_at at time zone b.time_zone)::date=p_day)>=cap then return; end if;
 end if;
 return query select g.dt from generate_series((p_day+b.opens_at) at time zone b.time_zone,(p_day+b.closes_at) at time zone b.time_zone,interval '15 minutes') g(dt)
 cross join lateral(select g.dt-make_interval(mins=>s.buffer_before_minutes) as f,g.dt+make_interval(mins=>s.duration_minutes+s.buffer_after_minutes) as e) x
 where g.dt>=now()+interval '1 hour' and x.f>=(p_day+b.opens_at) at time zone b.time_zone and x.e<=(p_day+b.closes_at) at time zone b.time_zone
 and exists(select 1 from private.staff_working_windows(p_staff_id,p_day) w where w.branch_id=b.id and w.starts_at<=x.f and w.ends_at>=x.e)
 and not exists(select 1 from public.appointments a where a.staff_id=p_staff_id and a.status not in ('cancelled','no_show') and tstzrange(a.occupied_from,a.occupied_until,'[)')&&tstzrange(x.f,x.e,'[)'))
 and not exists(select 1 from public.service_resource_requirements sr where sr.tenant_id=t and sr.service_id=s.id and sr.quantity>(select coalesce(sum(greatest(0,re.capacity-coalesce((select sum(ar.units) from public.appointment_resources ar join public.appointments ap on ap.id=ar.appointment_id where ar.resource_id=re.id and ap.status not in ('cancelled','no_show') and tstzrange(ap.occupied_from,ap.occupied_until,'[)')&&tstzrange(x.f,x.e,'[)')),0))),0) from public.resources re where re.tenant_id=t and re.branch_id=b.id and re.resource_type_id=sr.resource_type_id and re.status='active'))
 order by g.dt;
end $$;
revoke all on function public.portal_slots(text,uuid,uuid,uuid,date) from public,anon,authenticated;
grant execute on function public.portal_slots(text,uuid,uuid,uuid,date) to authenticated;
create function public.portal_command(p_slug text,p_request_id uuid,p_payload jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare t uuid; c uuid; u uuid:=auth.uid(); op text:=p_payload->>'op'; prior public.portal_requests%rowtype; a public.appointments%rowtype; i public.invoices%rowtype; v uuid; used_package boolean:=false;
begin
 select tenant_id into t from public.portal_business(p_slug);
 select customer_id into c from public.portal_accounts where tenant_id=t and user_id=u;
 if not private.portal_owns(t,c) then raise exception 'forbidden' using errcode='42501'; end if;
 if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>3000 then raise exception 'invalid_request'; end if;
 perform pg_advisory_xact_lock(hashtextextended('portal-command:'||t::text||':'||u::text,0));
 select * into prior from public.portal_requests where tenant_id=t and user_id=u and request_id=p_request_id;
 if found then if prior.payload<>p_payload then raise exception 'idempotency_conflict'; end if; return prior.result; end if;
 if not private.rate_limit_hit('portal.command:'||u::text,20,3600) then raise exception 'rate_limited'; end if;
 if op='book' then
 if (select count(*) from public.appointments where tenant_id=t and customer_id=c and status='confirmed' and starts_at>now())>=5 then raise exception 'booking_limit'; end if;
 v:=private.portal_book_core(t,(p_payload->>'branchId')::uuid,c,(p_payload->>'serviceId')::uuid,(p_payload->>'staffId')::uuid,(p_payload->>'startsAt')::timestamptz,'online',null);
 elsif op in ('cancel','reschedule') then
 select * into a from public.appointments where tenant_id=t and customer_id=c and id=(p_payload->>'appointmentId')::uuid for update;
 if not found or a.status<>'confirmed' or a.version is distinct from (p_payload->>'version')::int or a.starts_at<now()+interval '24 hours' then raise exception 'contact_business'; end if;
 select * into i from public.invoices where tenant_id=t and appointment_id=a.id for update;
 if not found or i.paid_paisa<>0 or i.status<>'open' then raise exception 'contact_business'; end if;
 if exists(select 1 from public.payment_records where tenant_id=t and invoice_id=i.id) then raise exception 'contact_business'; end if;
 if to_regclass('public.package_uses') is not null then execute 'select exists(select 1 from public.package_uses where tenant_id=$1 and appointment_id=$2)' into used_package using t,a.id; end if;
 if used_package then raise exception 'contact_business'; end if;
 update public.appointments set status='cancelled',version=version+1 where id=a.id;
 update public.invoices set status='void',version=version+1 where id=i.id;
 perform private.log_audit_event('appointment.status_changed',t,'appointment',a.id::text,'success','{"status":"cancelled"}');
 v:=a.id;
 if op='reschedule' then v:=private.portal_book_core(t,a.branch_id,c,a.service_id,a.staff_id,(p_payload->>'startsAt')::timestamptz,'online',null); end if;
 elsif op='profile' then
 if length(btrim(coalesce(p_payload->>'name',''))) not between 2 and 120 or private.customer_has_hidden_chars(p_payload->>'name') or p_payload->>'name' ~ '[[:cntrl:]]' then raise exception 'invalid_profile'; end if;
 update public.customers set full_name=btrim(p_payload->>'name'),version=version+1 where tenant_id=t and id=c; v:=c;
 else raise exception 'invalid_operation'; end if;
 insert into public.portal_requests values(t,u,p_request_id,p_payload,v);
 perform private.log_audit_event('portal.changed',t,'customer',c::text,'success',jsonb_build_object('operation',op));
 return v;
end $$;
revoke all on function public.portal_command(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.portal_command(text,uuid,jsonb) to authenticated;
create function public.portal_dashboard(p_slug text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t uuid;c uuid; packages jsonb:='[]'; 
begin
 select tenant_id into t from public.portal_business(p_slug);
 select customer_id into c from public.portal_accounts where tenant_id=t and user_id=auth.uid();
 if not private.portal_owns(t,c) then return jsonb_build_object('registered',false); end if;
 if to_regclass('public.package_purchases') is not null then execute 'select coalesce(jsonb_agg(to_jsonb(p)),''[]'') from (select id,plan_name,sessions_total,sessions_remaining,starts_on,expires_on,status from public.package_purchases where tenant_id=$1 and customer_id=$2 order by created_at desc limit 100) p' into packages using t,c; end if;
 return jsonb_build_object('registered',true,'profile',(select jsonb_build_object('name',full_name,'phone',phone_e164,'email',email) from public.customers where tenant_id=t and id=c),
 'appointments',(select coalesce(jsonb_agg(to_jsonb(a)), '[]') from (select ap.id,ap.version,ap.branch_id,ap.service_id,ap.staff_id,ap.starts_at,ap.ends_at,ap.status,ap.price_paisa,s.name as service_name,b.name as branch_name,sp.display_name as staff_name from public.appointments ap join public.services s on s.id=ap.service_id join public.branches b on b.id=ap.branch_id join public.staff_profiles sp on sp.id=ap.staff_id where ap.tenant_id=t and ap.customer_id=c order by ap.starts_at desc limit 100) a),
 'invoices',(select coalesce(jsonb_agg(to_jsonb(i)), '[]') from (select id,appointment_id,total_paisa,paid_paisa,status,created_at from public.invoices where tenant_id=t and customer_id=c order by created_at desc limit 100) i),'packages',packages);
end $$;
revoke all on function public.portal_dashboard(text) from public,anon,authenticated;
grant execute on function public.portal_dashboard(text) to authenticated;
