-- FEAT-014: atomic service bookings and capacity-safe allocations.
-- All writes use audited, tenant-checked definer RPCs. No API-role table writes.
create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  branch_id uuid not null,
  customer_id uuid not null,
  service_id uuid not null,
  staff_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  occupied_from timestamptz not null,
  occupied_until timestamptz not null,
  price_paisa bigint not null check (price_paisa >= 0),
  status text not null default 'confirmed'
    check (status in ('confirmed','checked_in','in_service','completed','cancelled','no_show')),
  source text not null default 'reception' check (source in ('reception','walk_in','online','mobile')),
  notes text check (notes is null or length(notes) <= 500),
  version integer not null default 1,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint appointments_tenant_id_id_key unique (tenant_id,id),
  constraint appointments_branch_fk foreign key (tenant_id,branch_id) references public.branches(tenant_id,id),
  constraint appointments_customer_fk foreign key (tenant_id,customer_id) references public.customers(tenant_id,id),
  constraint appointments_service_fk foreign key (tenant_id,service_id) references public.services(tenant_id,id),
  constraint appointments_staff_fk foreign key (tenant_id,staff_id) references public.staff_profiles(tenant_id,id),
  constraint appointments_time_valid check (starts_at < ends_at and occupied_from <= starts_at and occupied_until >= ends_at),
  constraint appointments_staff_exclusive exclude using gist
    (staff_id with =, tstzrange(occupied_from,occupied_until,'[)') with &&)
    where (status not in ('cancelled','no_show'))
);
create index appointments_tenant_start on public.appointments(tenant_id,starts_at);
create index appointments_branch_date on public.appointments(tenant_id,branch_id,starts_at);
create index appointments_customer_idx on public.appointments(customer_id,starts_at desc);
create trigger appointments_updated_at before update on public.appointments
  for each row execute function private.set_updated_at();

create table public.appointment_resources (
  tenant_id uuid not null,
  appointment_id uuid not null,
  resource_id uuid not null,
  units integer not null default 1 check(units between 1 and 50),
  primary key (appointment_id,resource_id),
  foreign key (tenant_id,appointment_id) references public.appointments(tenant_id,id),
  foreign key (tenant_id,resource_id) references public.resources(tenant_id,id)
);
create index appointment_resources_resource_idx on public.appointment_resources(resource_id);

alter table public.appointments enable row level security;
alter table public.appointment_resources enable row level security;
create policy appointments_read on public.appointments for select to authenticated using
  (private.has_branch_permission(tenant_id,branch_id,'appointment.view')
   or private.has_branch_permission(tenant_id,branch_id,'frontdesk.view')
   or (private.has_permission(tenant_id,'appointment.view_own')
      and staff_id in (select private.my_staff_ids())));
create policy appointment_resources_read on public.appointment_resources for select to authenticated
  using (appointment_id in (select id from public.appointments));
create policy appointments_mfa on public.appointments as restrictive for all to authenticated
  using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()));
create policy appointment_resources_mfa on public.appointment_resources as restrictive for all to authenticated
  using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()));
revoke all on public.appointments,public.appointment_resources from anon,authenticated;
grant select on public.appointments,public.appointment_resources to authenticated;

-- Ongoing reservations: a single tenant-day advisory lock serializes resource allocation and the
-- daily medical capacity count. The exclusion constraint independently defends provider overlaps.
create function public.create_appointment(
  p_tenant_id uuid, p_branch_id uuid, p_customer_id uuid, p_service_id uuid,
  p_staff_id uuid, p_starts_at timestamptz, p_source text default 'reception',
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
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
  if p_source not in ('reception','walk_in','online','mobile') or length(coalesce(p_notes,'')) > 500 then
    raise exception 'invalid_input' using errcode = 'P0001';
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
revoke all on function public.create_appointment(uuid,uuid,uuid,uuid,uuid,timestamptz,text,text) from public,anon;
grant execute on function public.create_appointment(uuid,uuid,uuid,uuid,uuid,timestamptz,text,text) to authenticated;

-- Only valid state transitions. Prepaid/deposit collection is FEAT-016; no payment data here.
create function public.change_appointment_status(p_id uuid,p_status text,p_version integer)
returns public.appointments
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.appointments%rowtype;
  v_uid uuid := auth.uid();
begin
  select * into v_row from public.appointments where id=p_id for update;
  if v_row.id is null or v_uid is null or not (select private.mfa_satisfied())
    or not private.has_branch_permission(v_row.tenant_id,v_row.branch_id,'appointment.status.update')
    then raise exception 'forbidden' using errcode='P0001'; end if;
  if v_row.version <> p_version then raise exception 'version_conflict' using errcode='P0001'; end if;
  if not ((v_row.status='confirmed' and p_status in ('checked_in','cancelled','no_show'))
         or (v_row.status='checked_in' and p_status in ('in_service','cancelled','no_show'))
         or (v_row.status='in_service' and p_status='completed')) then
    raise exception 'invalid_transition' using errcode='P0001';
  end if;
  update public.appointments set status=p_status,version=version+1 where id=p_id returning * into v_row;
  perform private.log_audit_event('appointment.status_changed',v_row.tenant_id,'appointment',p_id::text,
    'success',jsonb_build_object('status',p_status));
  return v_row;
end;
$$;
revoke all on function public.change_appointment_status(uuid,text,integer) from public,anon;
grant execute on function public.change_appointment_status(uuid,text,integer) to authenticated;

comment on function public.create_appointment(uuid,uuid,uuid,uuid,uuid,timestamptz,text,text)
  is 'FEAT-014: atomic, tenant-scoped appointment booking. Locks tenant/local day; checks staff, capacity, resources, permissions, roster; audits. SECURITY DEFINER with verified membership.';
