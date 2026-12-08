-- FEAT-014 KI-07: staff see a provider's free start times before booking instead of learning of a
-- conflict when they save. Read-only helper for the booking form. Forward-only.
--
-- public.booking_availability returns, for one branch, service and local day, one row per bookable provider
-- of the branch with the start times (15-minute grid, ascending) at which they could take the service.
-- One row per provider keeps the answer within the Data API row cap (max_rows) for large teams. It applies the checks of
-- create_appointment, except the industry daily capacity is applied per provider rather than per slot:
--   * branch opening hours and the provider's working windows (weekly hours, date rosters, leave),
--     buffers included;
--   * no overlapping booking of the provider;
--   * enough free units of every required resource type at the branch;
--   * not in the past, and the service's industry minimum-notice rule;
--   * clinics: the provider's daily patient limit.
-- The answer is advisory: create_appointment re-checks everything under its locks when the booking is
-- saved. Callers need appointment.create at the branch; a provider who may only see their own
-- appointments sees only their own times (as when booking). Rate-limited.

create function public.booking_availability(p_tenant_id uuid, p_branch_id uuid, p_service_id uuid,
    p_day date, p_staff_id uuid default null)
returns table (staff_id uuid, starts_at timestamptz[])
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_tenant public.tenants%rowtype;
  v_branch public.branches%rowtype;
  v_s public.services%rowtype;
  v_today date;
  v_own_only boolean;
  v_notice int;
  v_cap int;
  v_open timestamptz;
  v_close timestamptz;
begin
  if v_uid is null or not private.mfa_satisfied()
     or not private.has_branch_permission(p_tenant_id, p_branch_id, 'appointment.create') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select * into v_tenant from public.tenants where id = p_tenant_id and status in ('trial', 'active');
  select * into v_branch from public.branches where id = p_branch_id and tenant_id = p_tenant_id and status = 'active';
  select * into v_s from public.services where id = p_service_id and tenant_id = p_tenant_id and status = 'active';
  if v_tenant.id is null or v_branch.id is null or v_s.id is null then
    raise exception 'unavailable' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.service_branches sb
                  where sb.tenant_id = p_tenant_id and sb.service_id = p_service_id and sb.branch_id = p_branch_id) then
    raise exception 'invalid_assignment' using errcode = 'P0001';
  end if;
  v_today := (now() at time zone v_branch.time_zone)::date;
  if p_day is null or p_day < v_today or p_day > v_today + 366 then
    raise exception 'invalid_start' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('appointment.availability:' || v_uid::text, 600, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  v_own_only := not private.has_branch_permission(p_tenant_id, p_branch_id, 'appointment.view')
            and not private.has_branch_permission(p_tenant_id, p_branch_id, 'frontdesk.view')
            and private.has_permission(p_tenant_id, 'appointment.view_own');
  select r.minimum_notice_minutes into v_notice
    from public.industry_settings cfg
    join public.industry_service_rules r on r.tenant_id = cfg.tenant_id and r.service_id = p_service_id and r.enabled
   where cfg.tenant_id = p_tenant_id and cfg.enabled;
  if lower(v_tenant.industry) in ('dental clinic','aesthetic clinic','physiotherapy','medical clinic','diagnostic centre','healthcare') then
    v_cap := coalesce((v_tenant.settings ->> 'default_daily_capacity')::int, 10)
           + case when coalesce((v_tenant.settings ->> 'allow_extended_shifts')::boolean, false)
                  then coalesce((v_tenant.settings ->> 'max_extra_patients')::int, 5) else 0 end;
  end if;
  v_open := (p_day + v_branch.opens_at) at time zone v_branch.time_zone;
  v_close := (p_day + v_branch.closes_at) at time zone v_branch.time_zone;

  return query
  with staff as (
    select sp.id
      from public.staff_profiles sp
      join public.staff_branches sb on sb.tenant_id = sp.tenant_id and sb.staff_id = sp.id and sb.branch_id = p_branch_id
     where sp.tenant_id = p_tenant_id and sp.status = 'active' and sp.bookable
       and (p_staff_id is null or sp.id = p_staff_id)
       and (not v_own_only or sp.id in (select private.my_staff_ids()))
       and (v_cap is null or (select count(*) from public.appointments a
                               where a.staff_id = sp.id and a.status not in ('cancelled', 'no_show')
                                 and (a.starts_at at time zone v_branch.time_zone)::date = p_day) < v_cap)
  ), win as (
    select st.id as sid, w.starts_at as ws, w.ends_at as we
      from staff st cross join lateral private.staff_working_windows(st.id, p_day) w
     where w.branch_id = p_branch_id
  ), grid as (
    select g.dt,
           g.dt - make_interval(mins => v_s.buffer_before_minutes) as f,
           g.dt + make_interval(mins => v_s.duration_minutes + v_s.buffer_after_minutes) as e
      from generate_series(v_open, v_close, interval '15 minutes') g(dt)
     where g.dt >= now() + make_interval(mins => coalesce(v_notice, 0))
  )
  select win.sid, array_agg(distinct grid.dt order by grid.dt)
    from grid join win on win.ws <= grid.f and win.we >= grid.e
   where grid.f >= v_open and grid.e <= v_close
     and (grid.f at time zone v_branch.time_zone)::date = p_day
     and (grid.e at time zone v_branch.time_zone)::date = p_day
     and not exists (select 1 from public.appointments a
                      where a.staff_id = win.sid and a.status not in ('cancelled', 'no_show')
                        and tstzrange(a.occupied_from, a.occupied_until, '[)') && tstzrange(grid.f, grid.e, '[)'))
     and not exists (
       select 1 from public.service_resource_requirements sr
        where sr.tenant_id = p_tenant_id and sr.service_id = p_service_id
          and sr.quantity > (
            select coalesce(sum(greatest(0, re.capacity - coalesce((
                     select sum(ar.units) from public.appointment_resources ar
                       join public.appointments ap on ap.id = ar.appointment_id
                      where ar.resource_id = re.id and ap.status not in ('cancelled', 'no_show')
                        and tstzrange(ap.occupied_from, ap.occupied_until, '[)') && tstzrange(grid.f, grid.e, '[)')), 0))), 0)
              from public.resources re
             where re.tenant_id = p_tenant_id and re.branch_id = p_branch_id
               and re.resource_type_id = sr.resource_type_id and re.status = 'active'))
   group by win.sid
   order by 1;
end;
$$;
comment on function public.booking_availability(uuid, uuid, uuid, date, uuid) is
  'SECURITY DEFINER: free start times per provider for the staff booking form (KI-07). Advisory; create_appointment re-checks. Requires appointment.create at the branch.';
revoke all on function public.booking_availability(uuid, uuid, uuid, date, uuid) from public, anon, authenticated;
grant execute on function public.booking_availability(uuid, uuid, uuid, date, uuid) to authenticated;
