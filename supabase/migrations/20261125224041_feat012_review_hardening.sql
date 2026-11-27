-- FEAT-012 Stage 8 review hardening (docs/features/FEAT-012/SECURITY_REVIEW.md). Forward-only.
--
-- M1  A manager could approve their own leave by unlinking their profile, deciding, and relinking.
--     save_staff_profile now refuses membership changes that involve the caller's own membership
--     (member_self_link) and any membership change while the profile has leave history
--     (member_change_has_leave, also m7: a new user must not see earlier leave reasons);
--     decide_leave also refuses requests the caller filed (requested_by = caller). Audit metadata
--     records previous_membership_id / membership_id.
-- m1  Separate rate-limit keys: leave.request 30/h, leave.decide 120/h, leave.cancel 120/h.
-- m2  staff_working_windows merges touching/overlapping windows of the same branch, like the TS module.
-- m3  Cancelling approved leave keeps decided_at/decided_by.
-- m4  Removing a branch from a profile deletes only FUTURE date exceptions there; past ones are history.
-- m5  decide_leave refuses requests that ended in the past and inactive staff.
-- Nits: shifts end at 23:59 at the latest (as the app validates); no-op profile saves don't bump the
--     version or audit; save_staff_week refuses inactive profiles.

-- m3 ------------------------------------------------------------------------------------------------
alter table public.leave_requests drop constraint leave_requests_decision_check;
alter table public.leave_requests add constraint leave_requests_decision_check check (
  (status = 'pending' and decided_at is null)
  or (status in ('approved', 'rejected') and decided_at is not null)
  or status = 'cancelled');

-- m4: date exceptions reference the branch directly, so removing an assignment keeps past history ----
alter table public.roster_exceptions drop constraint roster_exceptions_assignment_fk;
alter table public.roster_exceptions add constraint roster_exceptions_branch_fk
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id) on delete restrict;

-- Nit: no shift ends at 24:00 (the app's validation refuses it; the database now agrees).
alter table public.staff_working_hours add constraint staff_working_hours_end_of_day_check check (ends_at <= '23:59');
alter table public.roster_exceptions add constraint roster_exceptions_end_of_day_check check (ends_at is null or ends_at <= '23:59');

-- save_staff_profile ---------------------------------------------------------------------------------
create or replace function public.save_staff_profile(
  p_tenant_id uuid,
  p_staff_id uuid,
  p_display_name text,
  p_title text,
  p_colour text,
  p_skills text[],
  p_bookable boolean,
  p_status text,
  p_membership_id uuid,
  p_branch_ids uuid[],
  p_expected_version integer
) returns public.staff_profiles
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(coalesce(p_display_name, ''));
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_colour text := lower(coalesce(p_colour, '#12877f'));
  v_skills text[];
  v_branches uuid[];
  v_old public.staff_profiles;
  v_old_branches uuid[] := '{}';
  v_row public.staff_profiles;
begin
  if v_uid is null or p_tenant_id is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  select coalesce(array_agg(distinct b order by b), '{}') into v_branches
    from unnest(coalesce(p_branch_ids, '{}')) b where b is not null;

  if p_staff_id is not null then
    select * into v_old from public.staff_profiles where id = p_staff_id for update;
    if not found or v_old.tenant_id <> p_tenant_id or not private.can_manage_staff(v_old.id, 'staff.manage') then
      raise exception 'forbidden' using errcode = 'P0001';
    end if;
    select coalesce(array_agg(branch_id order by branch_id), '{}') into v_old_branches
      from public.staff_branches where staff_id = v_old.id;
  elsif not private.has_permission(p_tenant_id, 'staff.manage') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(v_branches) b where not private.has_branch_permission(p_tenant_id, b, 'staff.manage')) then
    raise exception 'branch_out_of_scope' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('staff.write:' || v_uid::text, 120, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  if length(v_name) not between 2 and 80 or (v_title is not null and length(v_title) > 80) then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if v_colour !~ '^#[0-9a-f]{6}$' or p_bookable is null or p_status is null or p_status not in ('active', 'inactive') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(x.tag order by x.n), '{}') into v_skills
    from (select distinct on (lower(btrim(t.s))) btrim(t.s) as tag, t.n
            from unnest(coalesce(p_skills, '{}')) with ordinality as t(s, n)
           where btrim(coalesce(t.s, '')) <> ''
           order by lower(btrim(t.s)), t.n) x;
  if cardinality(v_skills) > 12 or exists (select 1 from unnest(v_skills) s where length(s) > 40) then
    raise exception 'invalid_skills' using errcode = 'P0001';
  end if;
  if cardinality(v_branches) = 0 then
    raise exception 'branch_required' using errcode = 'P0001';
  end if;
  if cardinality(v_branches) > 20 or exists (
       select 1 from unnest(v_branches) b
        where not exists (select 1 from public.branches br where br.id = b and br.tenant_id = p_tenant_id)) then
    raise exception 'invalid_branch' using errcode = 'P0001';
  end if;

  -- Linking (M1, m7). Nobody links or unlinks their OWN membership; a profile with leave history keeps
  -- its link (otherwise leave could be decided by its owner, or a new person would see old reasons).
  if v_old.membership_id is distinct from p_membership_id
     and (p_staff_id is not null or p_membership_id is not null) then
    if exists (select 1 from public.memberships m
                where m.id in (v_old.membership_id, p_membership_id) and m.user_id = v_uid) then
      raise exception 'member_self_link' using errcode = 'P0001';
    end if;
    if p_staff_id is not null and exists (select 1 from public.leave_requests l where l.staff_id = v_old.id) then
      raise exception 'member_change_has_leave' using errcode = 'P0001';
    end if;
  end if;
  if p_membership_id is not null and (
       not exists (select 1 from public.memberships m
                    where m.id = p_membership_id and m.tenant_id = p_tenant_id and m.status = 'active')
       or p_membership_id not in (select private.visible_membership_ids())) then
    raise exception 'invalid_member' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.staff_profiles s
              where s.tenant_id = p_tenant_id and s.membership_id = p_membership_id
                and s.id is distinct from p_staff_id) then
    raise exception 'member_already_linked' using errcode = 'P0001';
  end if;

  if p_staff_id is null then
    if (select count(*) from public.staff_profiles s where s.tenant_id = p_tenant_id) >= 500 then
      raise exception 'staff_limit_reached' using errcode = 'P0001';
    end if;
    insert into public.staff_profiles (tenant_id, membership_id, display_name, title, colour, skills, bookable, status)
    values (p_tenant_id, p_membership_id, v_name, v_title, v_colour, v_skills, p_bookable, p_status)
    returning * into v_row;
  else
    if p_expected_version is null or v_old.version <> p_expected_version then
      raise exception 'staff_version_conflict' using errcode = 'P0001';
    end if;
    -- No-op save: nothing changes, no version bump, no audit event.
    if v_old.membership_id is not distinct from p_membership_id and v_old.display_name = v_name
       and v_old.title is not distinct from v_title and v_old.colour = v_colour and v_old.skills = v_skills
       and v_old.bookable = p_bookable and v_old.status = p_status and v_old_branches = v_branches then
      return v_old;
    end if;
    update public.staff_profiles
       set membership_id = p_membership_id, display_name = v_name, title = v_title, colour = v_colour,
           skills = v_skills, bookable = p_bookable, status = p_status, version = v_old.version + 1
     where id = v_old.id
    returning * into v_row;
    -- m4: future date exceptions at removed branches go; past ones stay as history. Weekly hours at
    -- removed branches go with the assignment (FK cascade).
    delete from public.roster_exceptions e
     where e.staff_id = v_row.id and not (e.branch_id = any (v_branches))
       and e.on_date >= private.tenant_today(p_tenant_id);
    delete from public.staff_branches where staff_id = v_row.id and not (branch_id = any (v_branches));
  end if;

  insert into public.staff_branches (tenant_id, staff_id, branch_id)
  select p_tenant_id, v_row.id, b from unnest(v_branches) b
  on conflict do nothing;

  perform private.log_audit_event(
    case when p_staff_id is null then 'staff.profile.created' else 'staff.profile.updated' end,
    p_tenant_id, 'staff_profile', v_row.id::text, 'success',
    jsonb_build_object(
      'display_name', v_row.display_name, 'status', v_row.status, 'bookable', v_row.bookable,
      'branches', to_jsonb(v_branches), 'membership_id', v_row.membership_id,
      'previous', case when p_staff_id is null then null else jsonb_build_object(
        'display_name', v_old.display_name, 'status', v_old.status, 'bookable', v_old.bookable,
        'branches', to_jsonb(v_old_branches), 'membership_id', v_old.membership_id) end));
  return v_row;
end;
$$;

-- save_staff_week: refuse inactive profiles (nit) ------------------------------------------------------
create or replace function public.save_staff_week(p_staff_id uuid, p_branch_id uuid, p_days jsonb)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_staff public.staff_profiles;
  v_branch public.branches;
  v_count integer;
begin
  if v_uid is null or p_staff_id is null or p_branch_id is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select * into v_staff from public.staff_profiles where id = p_staff_id for update;
  if not found or not private.has_branch_permission(v_staff.tenant_id, p_branch_id, 'roster.manage') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.staff_branches sb where sb.staff_id = v_staff.id and sb.branch_id = p_branch_id) then
    raise exception 'staff_not_at_branch' using errcode = 'P0001';
  end if;
  if v_staff.status <> 'active' then
    raise exception 'staff_inactive' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('roster.write:' || v_uid::text, 240, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  select * into v_branch from public.branches where id = p_branch_id;

  if p_days is null or jsonb_typeof(p_days) <> 'array' or jsonb_array_length(p_days) > 21 then
    raise exception 'invalid_hours' using errcode = 'P0001';
  end if;
  begin
    if exists (select 1 from private.parse_week(p_days) w
                where w.weekday is null or w.weekday not between 1 and 7
                   or w.starts_at is null or w.ends_at is null or w.ends_at <= w.starts_at
                   or w.ends_at > '23:59'
                   or (w.break_starts_at is null) <> (w.break_ends_at is null)
                   or (w.break_starts_at is not null and not (w.break_starts_at >= w.starts_at
                       and w.break_ends_at > w.break_starts_at and w.break_ends_at <= w.ends_at))) then
      raise exception 'invalid_hours' using errcode = 'P0001';
    end if;
  exception when invalid_datetime_format or datetime_field_overflow or invalid_text_representation
                 or numeric_value_out_of_range then
    raise exception 'invalid_hours' using errcode = 'P0001';
  end;
  if exists (select 1 from private.parse_week(p_days) w where w.starts_at < v_branch.opens_at or w.ends_at > v_branch.closes_at) then
    raise exception 'outside_branch_hours' using errcode = 'P0001';
  end if;

  delete from public.staff_working_hours where staff_id = v_staff.id and branch_id = p_branch_id;
  begin
    insert into public.staff_working_hours (tenant_id, staff_id, branch_id, weekday, starts_at, ends_at, break_starts_at, break_ends_at)
    select v_staff.tenant_id, v_staff.id, p_branch_id, w.weekday, w.starts_at, w.ends_at, w.break_starts_at, w.break_ends_at
      from private.parse_week(p_days) w;
  exception when exclusion_violation then
    raise exception 'shift_overlap' using errcode = 'P0001';
  end;
  get diagnostics v_count = row_count;

  perform private.log_audit_event('roster.hours.updated', v_staff.tenant_id, 'staff_profile', v_staff.id::text, 'success',
    jsonb_build_object('branch_id', p_branch_id, 'shifts', v_count,
      'days', (select coalesce(jsonb_agg(jsonb_build_object('weekday', w.weekday, 'starts_at', w.starts_at, 'ends_at', w.ends_at)
                                         order by w.weekday, w.starts_at), '[]'::jsonb) from private.parse_week(p_days) w)));
  return v_count;
end;
$$;

-- request_leave: own rate-limit key (m1) ----------------------------------------------------------------
create or replace function public.request_leave(
  p_staff_id uuid, p_leave_type text, p_starts_on date, p_ends_on date, p_reason text
) returns public.leave_requests
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_staff public.staff_profiles;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_self boolean;
  v_row public.leave_requests;
begin
  if v_uid is null or p_staff_id is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select * into v_staff from public.staff_profiles where id = p_staff_id for update;
  if not found then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  v_self := v_staff.id in (select private.my_staff_ids());
  if not ((v_self and private.has_permission(v_staff.tenant_id, 'leave.request'))
          or private.can_manage_staff(v_staff.id, 'leave.approve')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('leave.request:' || v_uid::text, 30, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if v_staff.status <> 'active' then
    raise exception 'staff_inactive' using errcode = 'P0001';
  end if;
  if p_leave_type is null or p_leave_type not in ('annual', 'sick', 'personal', 'unpaid', 'other') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if length(v_reason) not between 2 and 300 then
    raise exception 'invalid_reason' using errcode = 'P0001';
  end if;
  if p_starts_on is null or p_ends_on is null or p_ends_on < p_starts_on then
    raise exception 'invalid_dates' using errcode = 'P0001';
  end if;
  if p_ends_on - p_starts_on > 60 then
    raise exception 'leave_too_long' using errcode = 'P0001';
  end if;
  if p_starts_on < private.tenant_today(v_staff.tenant_id) then
    raise exception 'date_in_past' using errcode = 'P0001';
  end if;
  if p_starts_on > private.tenant_today(v_staff.tenant_id) + 366 then
    raise exception 'date_too_far' using errcode = 'P0001';
  end if;
  begin
    insert into public.leave_requests (tenant_id, staff_id, leave_type, starts_on, ends_on, reason, requested_by)
    values (v_staff.tenant_id, v_staff.id, p_leave_type, p_starts_on, p_ends_on, v_reason, v_uid)
    returning * into v_row;
  exception when exclusion_violation then
    raise exception 'leave_overlap' using errcode = 'P0001';
  end;
  perform private.log_audit_event('leave.requested', v_staff.tenant_id, 'leave_request', v_row.id::text, 'success',
    jsonb_build_object('staff_id', v_staff.id, 'leave_type', v_row.leave_type, 'starts_on', v_row.starts_on,
                       'ends_on', v_row.ends_on, 'on_behalf', not v_self));
  return v_row;
end;
$$;

-- decide_leave (M1, m1, m5) ---------------------------------------------------------------------------
create or replace function public.decide_leave(p_leave_id uuid, p_decision text, p_note text, p_expected_version integer)
returns public.leave_requests
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_old public.leave_requests;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_row public.leave_requests;
begin
  if v_uid is null or p_leave_id is null or p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select * into v_old from public.leave_requests where id = p_leave_id for update;
  if not found or not private.can_manage_staff(v_old.staff_id, 'leave.approve') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  -- Own leave: the profile is linked to the caller, or the caller filed the request (M1).
  if v_old.staff_id in (select private.my_staff_ids()) or v_old.requested_by = v_uid then
    raise exception 'cannot_decide_own_leave' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('leave.decide:' || v_uid::text, 120, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if v_old.status <> 'pending' then
    raise exception 'leave_not_pending' using errcode = 'P0001';
  end if;
  if p_expected_version is null or v_old.version <> p_expected_version then
    raise exception 'leave_version_conflict' using errcode = 'P0001';
  end if;
  if v_old.ends_on < private.tenant_today(v_old.tenant_id) then
    raise exception 'leave_in_past' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.staff_profiles s where s.id = v_old.staff_id and s.status <> 'active') then
    raise exception 'staff_inactive' using errcode = 'P0001';
  end if;
  if v_note is not null and length(v_note) > 300 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  update public.leave_requests
     set status = p_decision, decided_by = v_uid, decided_at = now(), decision_note = v_note,
         version = v_old.version + 1
   where id = v_old.id
  returning * into v_row;

  perform private.log_audit_event(
    case when p_decision = 'approved' then 'leave.approved' else 'leave.rejected' end,
    v_row.tenant_id, 'leave_request', v_row.id::text, 'success',
    jsonb_build_object('staff_id', v_row.staff_id, 'starts_on', v_row.starts_on, 'ends_on', v_row.ends_on));
  return v_row;
end;
$$;

-- cancel_leave (m1, m3) ---------------------------------------------------------------------------------
create or replace function public.cancel_leave(p_leave_id uuid, p_expected_version integer)
returns public.leave_requests
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_old public.leave_requests;
  v_row public.leave_requests;
begin
  if v_uid is null or p_leave_id is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select * into v_old from public.leave_requests where id = p_leave_id for update;
  if not found or not (
       (v_old.staff_id in (select private.my_staff_ids()) and private.has_permission(v_old.tenant_id, 'leave.request'))
       or private.can_manage_staff(v_old.staff_id, 'leave.approve')) then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('leave.cancel:' || v_uid::text, 120, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if v_old.status not in ('pending', 'approved') or v_old.ends_on < private.tenant_today(v_old.tenant_id) then
    raise exception 'leave_not_cancellable' using errcode = 'P0001';
  end if;
  if p_expected_version is null or v_old.version <> p_expected_version then
    raise exception 'leave_version_conflict' using errcode = 'P0001';
  end if;

  update public.leave_requests
     set status = 'cancelled', cancelled_by = v_uid, cancelled_at = now(), version = v_old.version + 1
   where id = v_old.id
  returning * into v_row;

  perform private.log_audit_event('leave.cancelled', v_row.tenant_id, 'leave_request', v_row.id::text, 'success',
    jsonb_build_object('staff_id', v_row.staff_id, 'previous_status', v_old.status));
  return v_row;
end;
$$;

-- staff_working_windows: merge touching/overlapping windows per branch (m2, parity with TS) -----------
create or replace function private.staff_working_windows(p_staff_id uuid, p_date date)
returns table (branch_id uuid, starts_at timestamptz, ends_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with staff as (
    select s.* from public.staff_profiles s
     where s.id = p_staff_id and s.status = 'active'
       and not exists (select 1 from public.leave_requests l
                        where l.staff_id = s.id and l.status = 'approved'
                          and p_date between l.starts_on and l.ends_on)
  ),
  exception_day as (
    select e.* from public.roster_exceptions e join staff s on s.id = e.staff_id where e.on_date = p_date
  ),
  shifts as (
    select e.branch_id, e.starts_at, e.ends_at, e.break_starts_at, e.break_ends_at
      from exception_day e where e.kind = 'shift'
       and not exists (select 1 from exception_day d where d.kind = 'day_off')
    union all
    select h.branch_id, h.starts_at, h.ends_at, h.break_starts_at, h.break_ends_at
      from public.staff_working_hours h join staff s on s.id = h.staff_id
     where h.weekday = extract(isodow from p_date)::smallint
       and not exists (select 1 from exception_day)
  ),
  pieces as (
    select p.branch_id, p.a, p.b
      from (select sh.branch_id, sh.starts_at as a, coalesce(sh.break_starts_at, sh.ends_at) as b from shifts sh
            union all
            select sh.branch_id, sh.break_ends_at, sh.ends_at from shifts sh where sh.break_ends_at is not null) p
      join public.branches br on br.id = p.branch_id and br.status = 'active'
      join public.staff_branches sb on sb.staff_id = p_staff_id and sb.branch_id = p.branch_id
     where p.b > p.a
  ),
  marked as (
    -- A piece starts a new island unless an earlier piece of the same branch reaches its start.
    select pc.*, case when max(pc.b) over (partition by pc.branch_id order by pc.a, pc.b
                                          rows between unbounded preceding and 1 preceding) >= pc.a
                      then 0 else 1 end as starts_island
      from pieces pc
  ),
  islands as (
    select m.*, sum(m.starts_island) over (partition by m.branch_id order by m.a, m.b) as island from marked m
  )
  select i.branch_id,
         (p_date + min(i.a)) at time zone br.time_zone,
         (p_date + max(i.b)) at time zone br.time_zone
    from islands i
    join public.branches br on br.id = i.branch_id
   group by i.branch_id, i.island, br.time_zone
   order by 2, 1;
$$;
revoke all on function private.staff_working_windows(uuid, date) from public, anon, authenticated;
grant execute on function private.staff_working_windows(uuid, date) to service_role;
