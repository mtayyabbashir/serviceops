-- FEAT-014 Stage 8 review hardening (2026-12-08). Forward-only.
--   H1  staff reschedule / reassign (public.reschedule_appointment), checked against appointment.update
--   H2  cancelling needs appointment.cancel as well as appointment.status.update
--   M1  check-in only on the booking's local day; no-show only after the start; undo check-in and
--       restore a no-show (re-reserving the slot) so a mis-click is not permanent
--   L3  staff bookings cannot claim the online channel
--   L5  a provider limited to their own appointments books only themselves
--   L6  status changes are rate limited

create or replace function public.create_appointment(p_tenant_id uuid, p_branch_id uuid, p_customer_id uuid, p_service_id uuid, p_staff_id uuid, p_starts_at timestamp with time zone, p_source text DEFAULT 'reception'::text, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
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
  if v_uid is null or not (select private.mfa_satisfied())
    or not private.has_branch_permission(p_tenant_id,p_branch_id,'appointment.create') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_starts_at is null or p_starts_at < now() - interval '15 minutes'
    or p_starts_at > now() + interval '366 days' then
    raise exception 'invalid_start' using errcode = 'P0001';
  end if;
  -- Staff bookings never claim the online channel (the portal books with source 'online').
  if p_source not in ('reception','walk_in','mobile') or length(coalesce(p_notes,'')) > 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  -- A provider who can only see their own appointments books only themselves (no probing colleagues).
  if not private.has_branch_permission(p_tenant_id,p_branch_id,'appointment.view')
     and not private.has_branch_permission(p_tenant_id,p_branch_id,'frontdesk.view')
     and private.has_permission(p_tenant_id,'appointment.view_own')
     and p_staff_id not in (select private.my_staff_ids()) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select * into v_tenant from public.tenants where id = p_tenant_id and status in ('trial','active');
  select * into v_branch from public.branches where id = p_branch_id and tenant_id = p_tenant_id and status = 'active';
  select * into v_s from public.services where id = p_service_id and tenant_id = p_tenant_id and status = 'active';
  select * into v_staff from public.staff_profiles where id = p_staff_id and tenant_id = p_tenant_id and status='active' and bookable;
  if v_tenant.id is null or v_branch.id is null or v_s.id is null or v_staff.id is null then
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
$$;

-- Status changes ------------------------------------------------------------------------------------
create or replace function public.change_appointment_status(p_id uuid,p_status text,p_version integer)
returns public.appointments
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.appointments%rowtype;
  v_uid uuid := auth.uid();
  v_tz text;
  v_old text;
begin
  select * into v_row from public.appointments where id=p_id for update;
  if v_row.id is null or v_uid is null or not (select private.mfa_satisfied())
    or not private.has_branch_permission(v_row.tenant_id,v_row.branch_id,'appointment.status.update')
    or (p_status='cancelled' and not private.has_branch_permission(v_row.tenant_id,v_row.branch_id,'appointment.cancel'))
    then raise exception 'forbidden' using errcode='P0001'; end if;
  if v_row.version <> p_version then raise exception 'version_conflict' using errcode='P0001'; end if;
  if not ((v_row.status='confirmed' and p_status in ('checked_in','cancelled','no_show'))
         or (v_row.status='checked_in' and p_status in ('in_service','cancelled','no_show','confirmed'))
         or (v_row.status='in_service' and p_status='completed')
         or (v_row.status='no_show' and p_status='confirmed')) then
    raise exception 'invalid_transition' using errcode='P0001';
  end if;
  select time_zone into v_tz from public.branches where id=v_row.branch_id;
  if p_status='checked_in' and (now() at time zone v_tz)::date <> (v_row.starts_at at time zone v_tz)::date then
    raise exception 'check_in_not_today' using errcode='P0001';
  end if;
  if p_status='no_show' and now() < v_row.starts_at then
    raise exception 'no_show_too_early' using errcode='P0001';
  end if;
  if v_row.status='no_show' then
    -- Restore: only on the booking's day, never once a package session was released for it.
    if (now() at time zone v_tz)::date <> (v_row.starts_at at time zone v_tz)::date then
      raise exception 'restore_not_today' using errcode='P0001';
    end if;
    if to_regclass('public.package_uses') is not null
       and exists (select 1 from public.package_uses u where u.appointment_id = v_row.id) then
      raise exception 'restore_package_booking' using errcode='P0001';
    end if;
  end if;
  if not private.rate_limit_hit('appointment.status:'||v_uid::text,600,3600) then
    raise exception 'rate_limited' using errcode='P0001';
  end if;
  v_old := v_row.status;
  begin
    update public.appointments set status=p_status,version=version+1 where id=p_id returning * into v_row;
  exception when exclusion_violation then
    raise exception 'staff_conflict' using errcode='P0001';
  end;
  if v_old='no_show' then
    -- The no-show voided the unpaid invoice; the restored booking is billable again.
    update public.invoices i set status='open', version=i.version+1
     where i.tenant_id=v_row.tenant_id and i.appointment_id=v_row.id and i.status='void' and i.paid_paisa=0;
  end if;
  perform private.log_audit_event('appointment.status_changed',v_row.tenant_id,'appointment',p_id::text,
    'success',jsonb_build_object('status',p_status,'from',v_old));
  return v_row;
end;
$$;

-- Reschedule / reassign -----------------------------------------------------------------------------
-- Moves a confirmed booking to a new start time and/or another provider at the same branch, keeping
-- the booking, its invoice and history. Re-runs every check create_appointment runs (opening hours,
-- roster and leave, provider overlap, resources, medical daily capacity) under the tenant-day locks of
-- both the old and the new day, taken in date order.
create function public.reschedule_appointment(p_id uuid, p_version integer, p_starts_at timestamptz, p_staff_id uuid)
returns public.appointments
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_row public.appointments%rowtype;
  v_old public.appointments%rowtype;
  v_s public.services%rowtype;
  v_staff public.staff_profiles%rowtype;
  v_branch public.branches%rowtype;
  v_tenant public.tenants%rowtype;
  v_end timestamptz;
  v_from timestamptz;
  v_until timestamptz;
  v_day date;
  v_old_day date;
  v_requirement record;
  v_resource record;
  v_needed int;
  v_count int;
  v_available int;
  v_capacity int;
begin
  select * into v_row from public.appointments where id=p_id for update;
  if v_row.id is null or v_uid is null or not (select private.mfa_satisfied())
     or not private.has_branch_permission(v_row.tenant_id,v_row.branch_id,'appointment.update') then
    raise exception 'forbidden' using errcode='P0001';
  end if;
  if v_row.version <> p_version then raise exception 'version_conflict' using errcode='P0001'; end if;
  if v_row.status <> 'confirmed' then raise exception 'invalid_transition' using errcode='P0001'; end if;
  if p_starts_at is null or p_staff_id is null or p_starts_at < now() or p_starts_at > now() + interval '366 days' then
    raise exception 'invalid_start' using errcode='P0001';
  end if;
  if p_starts_at = v_row.starts_at and p_staff_id = v_row.staff_id then return v_row; end if;
  if not private.rate_limit_hit('appointment.update:'||v_uid::text,120,3600) then
    raise exception 'rate_limited' using errcode='P0001';
  end if;
  select * into v_tenant from public.tenants where id=v_row.tenant_id and status in ('trial','active');
  select * into v_branch from public.branches where id=v_row.branch_id and status='active';
  select * into v_s from public.services where id=v_row.service_id;
  select * into v_staff from public.staff_profiles
   where id=p_staff_id and tenant_id=v_row.tenant_id and status='active' and bookable;
  if v_tenant.id is null or v_branch.id is null or v_staff.id is null then
    raise exception 'unavailable' using errcode='P0001';
  end if;
  if not exists(select 1 from public.staff_branches sb where sb.tenant_id=v_row.tenant_id
                 and sb.staff_id=p_staff_id and sb.branch_id=v_row.branch_id) then
    raise exception 'invalid_assignment' using errcode='P0001';
  end if;
  -- Keep the booked duration and buffers (the service may have changed since it was booked).
  v_end := p_starts_at + (v_row.ends_at - v_row.starts_at);
  v_from := p_starts_at - (v_row.starts_at - v_row.occupied_from);
  v_until := v_end + (v_row.occupied_until - v_row.ends_at);
  v_day := (p_starts_at at time zone v_branch.time_zone)::date;
  v_old_day := (v_row.starts_at at time zone v_branch.time_zone)::date;
  if (v_from at time zone v_branch.time_zone)::date <> v_day
    or (v_until at time zone v_branch.time_zone)::date <> v_day
    or (v_from at time zone v_branch.time_zone)::time < v_branch.opens_at
    or (v_until at time zone v_branch.time_zone)::time > v_branch.closes_at then
    raise exception 'outside_branch_hours' using errcode='P0001';
  end if;
  if not exists(select 1 from private.staff_working_windows(p_staff_id,v_day) w
                where w.branch_id=v_row.branch_id and w.starts_at<=v_from and w.ends_at>=v_until) then
    raise exception 'outside_staff_roster' using errcode='P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_row.tenant_id::text||'|'||least(v_day,v_old_day)::text,0));
  if v_day <> v_old_day then
    perform pg_advisory_xact_lock(hashtextextended(v_row.tenant_id::text||'|'||greatest(v_day,v_old_day)::text,0));
  end if;
  if exists(select 1 from public.appointments a where a.staff_id=p_staff_id and a.id<>v_row.id
             and a.status not in ('cancelled','no_show')
             and tstzrange(a.occupied_from,a.occupied_until,'[)') && tstzrange(v_from,v_until,'[)')) then
    raise exception 'staff_conflict' using errcode='P0001';
  end if;
  if lower(v_tenant.industry) in ('dental clinic','aesthetic clinic','physiotherapy','medical clinic','diagnostic centre','healthcare') then
    v_capacity := coalesce((v_tenant.settings->>'default_daily_capacity')::int,10);
    if coalesce((v_tenant.settings->>'allow_extended_shifts')::boolean,false) then
      v_capacity := v_capacity + coalesce((v_tenant.settings->>'max_extra_patients')::int,5);
    end if;
    select count(*) into v_count from public.appointments a
     where a.staff_id=p_staff_id and a.id<>v_row.id and a.status not in ('cancelled','no_show')
       and (a.starts_at at time zone v_branch.time_zone)::date = v_day;
    if v_count >= v_capacity then raise exception 'daily_capacity_reached' using errcode='P0001'; end if;
  end if;
  v_old := v_row;
  delete from public.appointment_resources where appointment_id=v_row.id;
  begin
    update public.appointments
       set starts_at=p_starts_at, ends_at=v_end, occupied_from=v_from, occupied_until=v_until,
           staff_id=p_staff_id, version=version+1
     where id=v_row.id returning * into v_row;
  exception when exclusion_violation then
    raise exception 'staff_conflict' using errcode='P0001';
  end;
  for v_requirement in
    select resource_type_id,quantity from public.service_resource_requirements
     where tenant_id=v_row.tenant_id and service_id=v_row.service_id order by resource_type_id
  loop
    v_needed := v_requirement.quantity;
    for v_resource in
      select id,capacity from public.resources where tenant_id=v_row.tenant_id
         and branch_id=v_row.branch_id and resource_type_id=v_requirement.resource_type_id
         and status='active' order by id
    loop
      select coalesce(sum(ar.units),0)::int into v_count from public.appointment_resources ar
        join public.appointments a on a.id=ar.appointment_id
       where ar.resource_id=v_resource.id and a.status not in ('cancelled','no_show')
         and tstzrange(a.occupied_from,a.occupied_until,'[)') && tstzrange(v_from,v_until,'[)');
      v_available := least(v_needed,v_resource.capacity-v_count);
      if v_available > 0 then
        insert into public.appointment_resources(tenant_id,appointment_id,resource_id,units)
          values(v_row.tenant_id,v_row.id,v_resource.id,v_available);
        v_needed := v_needed-v_available;
      end if;
      exit when v_needed=0;
    end loop;
    if v_needed>0 then raise exception 'resource_conflict' using errcode='P0001'; end if;
  end loop;
  perform private.log_audit_event('appointment.rescheduled',v_row.tenant_id,'appointment',v_row.id::text,'success',
    jsonb_build_object('from',jsonb_build_object('starts_at',v_old.starts_at,'staff_id',v_old.staff_id),
                       'to',jsonb_build_object('starts_at',v_row.starts_at,'staff_id',v_row.staff_id)));
  return v_row;
end;
$$;
revoke all on function public.reschedule_appointment(uuid,integer,timestamptz,uuid) from public,anon;
grant execute on function public.reschedule_appointment(uuid,integer,timestamptz,uuid) to authenticated;
comment on function public.reschedule_appointment(uuid,integer,timestamptz,uuid) is
  'FEAT-014: moves a confirmed booking (time and/or provider, same branch) with the create checks, under the old and new tenant-day locks. SECURITY DEFINER; appointment.update at the branch.';
