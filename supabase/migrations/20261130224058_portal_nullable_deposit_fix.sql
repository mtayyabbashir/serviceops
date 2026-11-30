CREATE OR REPLACE FUNCTION private.portal_book_core(p_tenant_id uuid, p_branch_id uuid, p_customer_id uuid, p_service_id uuid, p_staff_id uuid, p_starts_at timestamp with time zone, p_source text DEFAULT 'reception'::text, p_notes text DEFAULT NULL::text)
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
  if v_tenant.id is null or v_branch.id is null or v_s.id is null or not v_s.online_bookable or coalesce(v_s.deposit_paisa,0)>0 or v_staff.id is null then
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

create or replace function public.portal_catalog(p_slug text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t uuid;
begin
 select tenant_id into t from public.portal_business(p_slug);
 if t is null then raise exception 'unavailable'; end if;
 return jsonb_build_object('branches',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'timezone',time_zone) order by name),'[]') from public.branches where tenant_id=t and status='active'),
 'services',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'price',s.price_paisa,'duration',s.duration_minutes,'branchId',sb.branch_id) order by s.name),'[]') from public.services s join public.service_branches sb on sb.tenant_id=s.tenant_id and sb.service_id=s.id join public.branches b on b.id=sb.branch_id and b.tenant_id=t and b.status='active' where s.tenant_id=t and s.status='active' and s.online_bookable and coalesce(s.deposit_paisa,0)=0),
 'staff',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.display_name,'branchId',sb.branch_id) order by s.display_name),'[]') from public.staff_profiles s join public.staff_branches sb on sb.staff_id=s.id and sb.tenant_id=s.tenant_id where s.tenant_id=t and s.status='active' and s.bookable));
end $$;
revoke all on function public.portal_catalog(text) from public,anon,authenticated;
grant execute on function public.portal_catalog(text) to authenticated;
create or replace function public.portal_slots(p_slug text,p_branch_id uuid,p_service_id uuid,p_staff_id uuid,p_day date)
returns table(starts_at timestamptz) language plpgsql security definer set search_path='' as $$
declare t uuid; c uuid; b public.branches%rowtype; s public.services%rowtype; v_t public.tenants%rowtype; cap int;
begin
 select tenant_id into t from public.portal_business(p_slug);
 select customer_id into c from public.portal_accounts where tenant_id=t and user_id=auth.uid();
 if not private.portal_owns(t,c) then raise exception 'forbidden' using errcode='42501'; end if;
 if not private.rate_limit_hit('portal.slots:'||auth.uid()::text,120,3600) then raise exception 'rate_limited'; end if;
 select * into b from public.branches where tenant_id=t and id=p_branch_id and status='active';
 select * into s from public.services where tenant_id=t and id=p_service_id and status='active' and online_bookable and coalesce(deposit_paisa,0)=0;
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
