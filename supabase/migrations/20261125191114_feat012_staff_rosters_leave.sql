-- FEAT-012 Staff, rosters & leave (docs/features/FEAT-012/TSD.md).
--
-- Bookable people (staff_profiles) per business, the branches they work at, their regular weekly hours,
-- date-specific roster exceptions (BR-WF-01) and leave requests with an approval workflow (BR-WF-03).
--
-- Security model
-- * Reads: RLS. A staff profile (and its branches, hours and exceptions) is visible to the person it is
--   linked to, and to holders of staff.view / staff.manage / roster.manage / leave.approve /
--   availability.view at one of its branches (or business-wide). Leave requests are visible to the
--   person and to holders of leave.approve / roster.manage / staff.manage (no availability.view: leave
--   reasons are personal). Restrictive *_mfa_satisfied policies as on every tenant table.
-- * Writes: API roles have NO write privileges on these tables. The SECURITY DEFINER functions below are
--   the reviewed write path: each derives the tenant from stored rows, checks permissions through the
--   MFA-aware helpers, enforces branch scope, validates input, rate-limits, and writes an audit event
--   in the same transaction. Errors are SQLSTATE P0001 with a stable message key (mapped in the app).
-- * Branch scope (D12-3): a change that affects the whole person (profile fields, a date exception that
--   overrides every branch, leave decisions) requires the permission at EVERY branch the person works
--   at (or business-wide). Weekly hours are per branch and need roster.manage at that branch only.

create extension if not exists btree_gist with schema extensions;

-- staff_profiles ---------------------------------------------------------------------------------
create table public.staff_profiles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete restrict,
  membership_id uuid,
  display_name text not null check (length(btrim(display_name)) between 2 and 80),
  title text check (title is null or length(btrim(title)) between 1 and 80),
  colour text not null default '#12877f' check (colour ~ '^#[0-9a-f]{6}$'),
  skills text[] not null default '{}' check (cardinality(skills) <= 12),
  bookable boolean not null default true,
  status text not null default 'active' check (status in ('active', 'inactive')),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint staff_profiles_membership_fk foreign key (tenant_id, membership_id)
    references public.memberships (tenant_id, id) on delete set null (membership_id),
  constraint staff_profiles_membership_key unique (tenant_id, membership_id),
  constraint staff_profiles_tenant_id_id_key unique (tenant_id, id)
);
comment on table public.staff_profiles is
  'FEAT-012: bookable people of a business (service providers and other rostered staff). Optionally linked to a membership so the person sees their own schedule. Deactivated, never deleted (BR-WF-05). Writes only via save_staff_profile.';
comment on column public.staff_profiles.skills is
  'Free-text skill tags (D12-6). Structured service-staff skills are linked in FEAT-014.';
create trigger staff_profiles_updated_at before update on public.staff_profiles
  for each row execute function private.set_updated_at();
alter table public.staff_profiles enable row level security;

-- staff_branches ---------------------------------------------------------------------------------
create table public.staff_branches (
  tenant_id uuid not null,
  staff_id uuid not null,
  branch_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (staff_id, branch_id),
  constraint staff_branches_staff_fk foreign key (tenant_id, staff_id)
    references public.staff_profiles (tenant_id, id) on delete cascade,
  constraint staff_branches_branch_fk foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete restrict,
  constraint staff_branches_tenant_staff_branch_key unique (tenant_id, staff_id, branch_id)
);
create index staff_branches_branch_idx on public.staff_branches (branch_id);
alter table public.staff_branches enable row level security;

-- staff_working_hours (regular weekly roster) ----------------------------------------------------
-- weekday is ISO (1 = Monday ... 7 = Sunday). Several rows per day are allowed (split shifts or two
-- branches) but never overlapping for the same person (exclusion constraint).
create table public.staff_working_hours (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  staff_id uuid not null,
  branch_id uuid not null,
  weekday smallint not null check (weekday between 1 and 7),
  starts_at time not null,
  ends_at time not null,
  break_starts_at time,
  break_ends_at time,
  created_at timestamptz not null default now(),
  constraint staff_working_hours_assignment_fk foreign key (tenant_id, staff_id, branch_id)
    references public.staff_branches (tenant_id, staff_id, branch_id) on delete cascade,
  constraint staff_working_hours_range_check check (ends_at > starts_at),  -- BR-WF-01
  constraint staff_working_hours_break_check check (
    (break_starts_at is null and break_ends_at is null)
    or (break_starts_at is not null and break_ends_at is not null
        and break_starts_at >= starts_at and break_ends_at > break_starts_at and break_ends_at <= ends_at)),
  constraint staff_working_hours_no_overlap exclude using gist (
    staff_id with =, weekday with =,
    tsrange(date '2000-01-03' + starts_at, date '2000-01-03' + ends_at) with &&)
);
create index staff_working_hours_tenant_idx on public.staff_working_hours (tenant_id, staff_id);
alter table public.staff_working_hours enable row level security;

-- roster_exceptions (date-specific roster) -------------------------------------------------------
-- A row for a date REPLACES the person's weekly hours for that whole date (prototype "published
-- shift"); 'day_off' means no work that date. One per person per date (BR-WF-01).
create table public.roster_exceptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  staff_id uuid not null,
  on_date date not null,
  kind text not null check (kind in ('shift', 'day_off')),
  branch_id uuid,
  starts_at time,
  ends_at time,
  break_starts_at time,
  break_ends_at time,
  note text check (note is null or length(note) <= 200),
  created_by uuid references auth.users (id) on delete set null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint roster_exceptions_staff_fk foreign key (tenant_id, staff_id)
    references public.staff_profiles (tenant_id, id) on delete cascade,
  constraint roster_exceptions_assignment_fk foreign key (tenant_id, staff_id, branch_id)
    references public.staff_branches (tenant_id, staff_id, branch_id) on delete cascade,
  constraint roster_exceptions_one_per_date unique (staff_id, on_date),  -- BR-WF-01
  constraint roster_exceptions_shape_check check (
    (kind = 'day_off' and branch_id is null and starts_at is null and ends_at is null
       and break_starts_at is null and break_ends_at is null)
    or (kind = 'shift' and branch_id is not null and starts_at is not null and ends_at is not null
       and ends_at > starts_at
       and ((break_starts_at is null and break_ends_at is null)
            or (break_starts_at is not null and break_ends_at is not null and break_starts_at >= starts_at
                and break_ends_at > break_starts_at and break_ends_at <= ends_at))))
);
create index roster_exceptions_tenant_date_idx on public.roster_exceptions (tenant_id, on_date);
create trigger roster_exceptions_updated_at before update on public.roster_exceptions
  for each row execute function private.set_updated_at();
alter table public.roster_exceptions enable row level security;

-- leave_requests -----------------------------------------------------------------------------------
-- Whole days in the branch's local calendar (D12-5). Pending and approved requests of one person never
-- overlap (exclusion constraint). Approved leave blocks availability (BR-BK-05, BR-WF-03).
create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  staff_id uuid not null,
  leave_type text not null check (leave_type in ('annual', 'sick', 'personal', 'unpaid', 'other')),
  starts_on date not null,
  ends_on date not null,
  reason text not null check (length(btrim(reason)) between 2 and 300),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by uuid references auth.users (id) on delete set null,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 300),
  cancelled_by uuid references auth.users (id) on delete set null,
  cancelled_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint leave_requests_staff_fk foreign key (tenant_id, staff_id)
    references public.staff_profiles (tenant_id, id) on delete cascade,
  constraint leave_requests_dates_check check (ends_on >= starts_on and ends_on - starts_on <= 60),  -- BR-WF-03
  constraint leave_requests_decision_check check (
    (status in ('approved', 'rejected')) = (decided_at is not null)),
  constraint leave_requests_no_overlap exclude using gist (
    staff_id with =, daterange(starts_on, ends_on, '[]') with &&)
    where (status in ('pending', 'approved'))
);
create index leave_requests_tenant_idx on public.leave_requests (tenant_id, starts_on);
create index leave_requests_staff_idx on public.leave_requests (staff_id, starts_on);
create trigger leave_requests_updated_at before update on public.leave_requests
  for each row execute function private.set_updated_at();
alter table public.leave_requests enable row level security;

-- Privileges: read through RLS only; every write goes through the functions below. ---------------
revoke insert, update, delete, truncate, references, trigger on
  public.staff_profiles, public.staff_branches, public.staff_working_hours, public.roster_exceptions,
  public.leave_requests
from authenticated;
grant select on
  public.staff_profiles, public.staff_branches, public.staff_working_hours, public.roster_exceptions,
  public.leave_requests
to authenticated;

-- Helpers ------------------------------------------------------------------------------------------
-- Staff profiles linked to the caller's own active membership (active business, MFA satisfied).
create function private.my_staff_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select s.id
    from public.staff_profiles s
    join public.memberships m on m.id = s.membership_id and m.tenant_id = s.tenant_id
   where m.user_id = auth.uid()
     and s.tenant_id in (select private.active_tenant_ids());
$$;

-- Staff the caller can reach through ANY of the given permissions: business-wide grants, or a grant at
-- one of the person's branches; plus the caller's own profile(s).
create function private.staff_ids_with_any(perms text[]) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select s.id
    from public.staff_profiles s
   where s.tenant_id in (select t from unnest(perms) p, lateral private.org_tenant_ids_with_permission(p) t)
  union
  select sb.staff_id
    from public.staff_branches sb
   where sb.branch_id in (select b from unnest(perms) p, lateral private.branch_ids_with_permission(p) b)
  union
  select private.my_staff_ids();
$$;

-- True when the caller holds `perm` business-wide in the person's business, or at EVERY branch the
-- person works at (and the person works at one or more branches). D12-3.
create function private.can_manage_staff(p_staff_id uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.staff_profiles s
     where s.id = p_staff_id
       and (s.tenant_id in (select private.org_tenant_ids_with_permission(perm))
            or (exists (select 1 from public.staff_branches sb where sb.staff_id = s.id)
                and not exists (
                  select 1 from public.staff_branches sb
                   where sb.staff_id = s.id
                     and sb.branch_id not in (select private.branch_ids_with_permission(perm))))));
$$;

-- The business's local date today (D12-5: dates are in the business time zone, Asia/Karachi).
create function private.tenant_today(p_tenant_id uuid) returns date
language sql stable security definer set search_path = '' as $$
  select (now() at time zone coalesce((select t.time_zone from public.tenants t where t.id = p_tenant_id), 'Asia/Karachi'))::date;
$$;

revoke all on function private.my_staff_ids(), private.staff_ids_with_any(text[]),
  private.can_manage_staff(uuid, text), private.tenant_today(uuid) from public, anon;
grant execute on function private.my_staff_ids(), private.staff_ids_with_any(text[]),
  private.can_manage_staff(uuid, text), private.tenant_today(uuid) to authenticated, service_role;

-- RLS policies -------------------------------------------------------------------------------------
create policy staff_profiles_select on public.staff_profiles for select to authenticated
  using (id in (select private.staff_ids_with_any(
    array['staff.view', 'staff.manage', 'roster.manage', 'leave.approve', 'availability.view'])));
create policy staff_branches_select on public.staff_branches for select to authenticated
  using (staff_id in (select private.staff_ids_with_any(
    array['staff.view', 'staff.manage', 'roster.manage', 'leave.approve', 'availability.view'])));
create policy staff_working_hours_select on public.staff_working_hours for select to authenticated
  using (staff_id in (select private.staff_ids_with_any(
    array['staff.view', 'staff.manage', 'roster.manage', 'leave.approve', 'availability.view'])));
create policy roster_exceptions_select on public.roster_exceptions for select to authenticated
  using (staff_id in (select private.staff_ids_with_any(
    array['staff.view', 'staff.manage', 'roster.manage', 'leave.approve', 'availability.view'])));
create policy leave_requests_select on public.leave_requests for select to authenticated
  using (staff_id in (select private.staff_ids_with_any(array['leave.approve', 'roster.manage', 'staff.manage'])));

do $$
declare
  t text;
begin
  foreach t in array array['staff_profiles', 'staff_branches', 'staff_working_hours', 'roster_exceptions',
                           'leave_requests'] loop
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()))',
      t || '_mfa_satisfied', t);
  end loop;
end;
$$;

-- save_staff_profile: create or update a person and their branches -------------------------------
create function public.save_staff_profile(
  p_tenant_id uuid,
  p_staff_id uuid,              -- null = create
  p_display_name text,
  p_title text,
  p_colour text,
  p_skills text[],
  p_bookable boolean,
  p_status text,
  p_membership_id uuid,         -- null = not linked to a user
  p_branch_ids uuid[],
  p_expected_version integer    -- required when updating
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
    -- Unknown person, or another business's: same answer (no probing).
    if not found or v_old.tenant_id <> p_tenant_id or not private.can_manage_staff(v_old.id, 'staff.manage') then
      raise exception 'forbidden' using errcode = 'P0001';
    end if;
    select coalesce(array_agg(branch_id order by branch_id), '{}') into v_old_branches
      from public.staff_branches where staff_id = v_old.id;
  elsif not private.has_permission(p_tenant_id, 'staff.manage') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  -- Every branch the person will work at must be in the caller's staff.manage scope.
  if exists (select 1 from unnest(v_branches) b where not private.has_branch_permission(p_tenant_id, b, 'staff.manage')) then
    raise exception 'branch_out_of_scope' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('staff.write:' || v_uid::text, 120, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  -- Input (the app validates with Zod too; the database is the authority).
  if length(v_name) not between 2 and 80 or (v_title is not null and length(v_title) > 80) then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if v_colour !~ '^#[0-9a-f]{6}$' or p_bookable is null or p_status is null or p_status not in ('active', 'inactive') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  -- Trimmed, empty tags dropped, duplicates removed ignoring case (first spelling wins), input order kept.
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
    update public.staff_profiles
       set membership_id = p_membership_id, display_name = v_name, title = v_title, colour = v_colour,
           skills = v_skills, bookable = p_bookable, status = p_status, version = v_old.version + 1
     where id = v_old.id
    returning * into v_row;
    -- Removing a branch also removes that branch's weekly hours and date exceptions (FK cascade).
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
      'branches', to_jsonb(v_branches), 'linked', v_row.membership_id is not null,
      'previous', case when p_staff_id is null then null else jsonb_build_object(
        'display_name', v_old.display_name, 'status', v_old.status, 'bookable', v_old.bookable,
        'branches', to_jsonb(v_old_branches), 'linked', v_old.membership_id is not null) end));
  return v_row;
end;
$$;

-- save_staff_week: replace a person's regular weekly hours at one branch ---------------------------
-- Parses the weekly-hours payload (no temporary tables in definer functions: a caller-owned temp table
-- could carry triggers). Cast errors surface to the caller, which maps them to 'invalid_hours'.
create function private.parse_week(p_days jsonb)
returns table (weekday smallint, starts_at time, ends_at time, break_starts_at time, break_ends_at time)
language sql immutable set search_path = '' as $$
  select (d ->> 'weekday')::smallint, (d ->> 'starts_at')::time, (d ->> 'ends_at')::time,
         nullif(d ->> 'break_starts_at', '')::time, nullif(d ->> 'break_ends_at', '')::time
    from jsonb_array_elements(p_days) d;
$$;
revoke all on function private.parse_week(jsonb) from public, anon, authenticated;

-- p_days: [{"weekday":1,"starts_at":"09:00","ends_at":"18:00","break_starts_at":"13:00","break_ends_at":"14:00"}, ...]
create function public.save_staff_week(p_staff_id uuid, p_branch_id uuid, p_days jsonb)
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

-- save_roster_exception: publish (or edit) a date-specific shift or day off -------------------------
create function public.save_roster_exception(
  p_staff_id uuid,
  p_exception_id uuid,          -- null = create
  p_on_date date,
  p_kind text,
  p_branch_id uuid,
  p_starts_at time,
  p_ends_at time,
  p_break_starts_at time,
  p_break_ends_at time,
  p_note text,
  p_expected_version integer    -- required when updating
) returns public.roster_exceptions
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_staff public.staff_profiles;
  v_old public.roster_exceptions;
  v_branch public.branches;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_row public.roster_exceptions;
begin
  if v_uid is null or p_staff_id is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select * into v_staff from public.staff_profiles where id = p_staff_id for update;
  -- A date exception replaces the person's hours at every branch, so it needs full scope (D12-3).
  if not found or not private.can_manage_staff(v_staff.id, 'roster.manage') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_exception_id is not null then
    select * into v_old from public.roster_exceptions where id = p_exception_id for update;
    if not found or v_old.staff_id <> v_staff.id then
      raise exception 'forbidden' using errcode = 'P0001';
    end if;
    if p_expected_version is null or v_old.version <> p_expected_version then
      raise exception 'exception_version_conflict' using errcode = 'P0001';
    end if;
    if v_old.on_date < private.tenant_today(v_staff.tenant_id) then
      raise exception 'date_in_past' using errcode = 'P0001';
    end if;
  end if;
  if not private.rate_limit_hit('roster.write:' || v_uid::text, 240, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  if p_on_date is null or p_kind is null or p_kind not in ('shift', 'day_off')
     or (v_note is not null and length(v_note) > 200) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_on_date < private.tenant_today(v_staff.tenant_id) then
    raise exception 'date_in_past' using errcode = 'P0001';
  end if;
  if p_on_date > private.tenant_today(v_staff.tenant_id) + 366 then
    raise exception 'date_too_far' using errcode = 'P0001';
  end if;
  if p_kind = 'shift' then
    if p_branch_id is null or not exists (
         select 1 from public.staff_branches sb where sb.staff_id = v_staff.id and sb.branch_id = p_branch_id) then
      raise exception 'staff_not_at_branch' using errcode = 'P0001';
    end if;
    if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at
       or (p_break_starts_at is null) <> (p_break_ends_at is null)
       or (p_break_starts_at is not null and not (p_break_starts_at >= p_starts_at
           and p_break_ends_at > p_break_starts_at and p_break_ends_at <= p_ends_at)) then
      raise exception 'invalid_hours' using errcode = 'P0001';
    end if;
    select * into v_branch from public.branches where id = p_branch_id;
    if p_starts_at < v_branch.opens_at or p_ends_at > v_branch.closes_at then
      raise exception 'outside_branch_hours' using errcode = 'P0001';
    end if;
  end if;

  begin
    if p_exception_id is null then
      insert into public.roster_exceptions (tenant_id, staff_id, on_date, kind, branch_id, starts_at, ends_at,
                                            break_starts_at, break_ends_at, note, created_by)
      values (v_staff.tenant_id, v_staff.id, p_on_date, p_kind,
              case when p_kind = 'shift' then p_branch_id end,
              case when p_kind = 'shift' then p_starts_at end, case when p_kind = 'shift' then p_ends_at end,
              case when p_kind = 'shift' then p_break_starts_at end, case when p_kind = 'shift' then p_break_ends_at end,
              v_note, v_uid)
      returning * into v_row;
    else
      update public.roster_exceptions
         set on_date = p_on_date, kind = p_kind,
             branch_id = case when p_kind = 'shift' then p_branch_id end,
             starts_at = case when p_kind = 'shift' then p_starts_at end,
             ends_at = case when p_kind = 'shift' then p_ends_at end,
             break_starts_at = case when p_kind = 'shift' then p_break_starts_at end,
             break_ends_at = case when p_kind = 'shift' then p_break_ends_at end,
             note = v_note, version = v_old.version + 1
       where id = v_old.id
      returning * into v_row;
    end if;
  exception when unique_violation then
    raise exception 'exception_exists' using errcode = 'P0001';
  end;

  perform private.log_audit_event(
    case when p_exception_id is null then 'roster.exception.created' else 'roster.exception.updated' end,
    v_staff.tenant_id, 'roster_exception', v_row.id::text, 'success',
    jsonb_build_object('staff_id', v_staff.id, 'on_date', v_row.on_date, 'kind', v_row.kind,
                       'branch_id', v_row.branch_id, 'starts_at', v_row.starts_at, 'ends_at', v_row.ends_at));
  return v_row;
end;
$$;

create function public.delete_roster_exception(p_exception_id uuid, p_expected_version integer)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_old public.roster_exceptions;
begin
  if v_uid is null or p_exception_id is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select * into v_old from public.roster_exceptions where id = p_exception_id for update;
  if not found or not private.can_manage_staff(v_old.staff_id, 'roster.manage') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if p_expected_version is null or v_old.version <> p_expected_version then
    raise exception 'exception_version_conflict' using errcode = 'P0001';
  end if;
  if v_old.on_date < private.tenant_today(v_old.tenant_id) then
    raise exception 'date_in_past' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('roster.write:' || v_uid::text, 240, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  delete from public.roster_exceptions where id = v_old.id;
  perform private.log_audit_event('roster.exception.deleted', v_old.tenant_id, 'roster_exception', v_old.id::text, 'success',
    jsonb_build_object('staff_id', v_old.staff_id, 'on_date', v_old.on_date, 'kind', v_old.kind));
end;
$$;

-- Leave workflow ---------------------------------------------------------------------------------
-- request_leave: for yourself (leave.request + a staff profile linked to you), or on behalf of someone
-- (leave.approve at every branch they work at). Always starts as pending.
create function public.request_leave(
  p_staff_id uuid,
  p_leave_type text,
  p_starts_on date,
  p_ends_on date,
  p_reason text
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
  if not private.rate_limit_hit('leave.write:' || v_uid::text, 30, 3600) then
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

-- decide_leave: approve or reject a pending request. Never your own (BR-WF-03 / D12-4).
create function public.decide_leave(p_leave_id uuid, p_decision text, p_note text, p_expected_version integer)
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
  if v_old.staff_id in (select private.my_staff_ids()) then
    raise exception 'cannot_decide_own_leave' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('leave.write:' || v_uid::text, 120, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if v_old.status <> 'pending' then
    raise exception 'leave_not_pending' using errcode = 'P0001';
  end if;
  if p_expected_version is null or v_old.version <> p_expected_version then
    raise exception 'leave_version_conflict' using errcode = 'P0001';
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

-- cancel_leave: the person (own pending/approved leave that has not ended) or an approver.
create function public.cancel_leave(p_leave_id uuid, p_expected_version integer)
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
  if not private.rate_limit_hit('leave.write:' || v_uid::text, 120, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if v_old.status not in ('pending', 'approved') or v_old.ends_on < private.tenant_today(v_old.tenant_id) then
    raise exception 'leave_not_cancellable' using errcode = 'P0001';
  end if;
  if p_expected_version is null or v_old.version <> p_expected_version then
    raise exception 'leave_version_conflict' using errcode = 'P0001';
  end if;

  update public.leave_requests
     set status = 'cancelled', cancelled_by = v_uid, cancelled_at = now(), decided_at = null,
         version = v_old.version + 1
   where id = v_old.id
  returning * into v_row;

  perform private.log_audit_event('leave.cancelled', v_row.tenant_id, 'leave_request', v_row.id::text, 'success',
    jsonb_build_object('staff_id', v_row.staff_id, 'previous_status', v_old.status));
  return v_row;
end;
$$;

-- Availability building block for FEAT-014 (internal) ----------------------------------------------
-- Working windows of one person on one LOCAL date, as instants. Mirrors workingWindows() in
-- src/modules/staff/availability.ts: inactive -> none; approved leave covering the date -> none; a date
-- exception replaces the weekly hours (day_off -> none); breaks are cut out; suspended branches and
-- branches the person no longer works at give nothing. Not executable by API roles: FEAT-014's booking
-- functions (SECURITY DEFINER) call it inside their transaction.
create function private.staff_working_windows(p_staff_id uuid, p_date date)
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
    union all
    select h.branch_id, h.starts_at, h.ends_at, h.break_starts_at, h.break_ends_at
      from public.staff_working_hours h join staff s on s.id = h.staff_id
     where h.weekday = extract(isodow from p_date)::smallint
       and not exists (select 1 from exception_day)
  ),
  pieces as (
    select sh.branch_id, sh.starts_at as a, coalesce(sh.break_starts_at, sh.ends_at) as b from shifts sh
    union all
    select sh.branch_id, sh.break_ends_at, sh.ends_at from shifts sh where sh.break_ends_at is not null
  )
  select p.branch_id,
         (p_date + p.a) at time zone br.time_zone,
         (p_date + p.b) at time zone br.time_zone
    from pieces p
    join public.branches br on br.id = p.branch_id and br.status = 'active'
    join public.staff_branches sb on sb.staff_id = p_staff_id and sb.branch_id = p.branch_id
   where p.b > p.a
   order by 2;
$$;
revoke all on function private.staff_working_windows(uuid, date) from public, anon, authenticated;
grant execute on function private.staff_working_windows(uuid, date) to service_role;

comment on function public.save_staff_profile(uuid, uuid, text, text, text, text[], boolean, text, uuid, uuid[], integer) is
  'SECURITY DEFINER (FEAT-012): only write path for staff profiles; staff.manage with branch scope, audit, rate limit.';
comment on function public.save_staff_week(uuid, uuid, jsonb) is
  'SECURITY DEFINER (FEAT-012): replaces weekly hours at one branch; roster.manage at that branch; overlap and branch-hours checks; audit.';
comment on function public.save_roster_exception(uuid, uuid, date, text, uuid, time, time, time, time, text, integer) is
  'SECURITY DEFINER (FEAT-012): date-specific shift/day off; roster.manage at every branch of the person; audit.';
comment on function public.delete_roster_exception(uuid, integer) is
  'SECURITY DEFINER (FEAT-012): removes a future date exception; roster.manage at every branch of the person; audit.';
comment on function public.request_leave(uuid, text, date, date, text) is
  'SECURITY DEFINER (FEAT-012): own leave (leave.request + linked profile) or on behalf (leave.approve, full scope); overlap check; audit.';
comment on function public.decide_leave(uuid, text, text, integer) is
  'SECURITY DEFINER (FEAT-012): approve/reject pending leave; leave.approve at every branch of the person; never own leave; audit.';
comment on function public.cancel_leave(uuid, integer) is
  'SECURITY DEFINER (FEAT-012): cancel own or (as approver) someone''s pending/approved leave that has not ended; audit.';

revoke all on function
  public.save_staff_profile(uuid, uuid, text, text, text, text[], boolean, text, uuid, uuid[], integer),
  public.save_staff_week(uuid, uuid, jsonb),
  public.save_roster_exception(uuid, uuid, date, text, uuid, time, time, time, time, text, integer),
  public.delete_roster_exception(uuid, integer),
  public.request_leave(uuid, text, date, date, text),
  public.decide_leave(uuid, text, text, integer),
  public.cancel_leave(uuid, integer)
from public, anon;
grant execute on function
  public.save_staff_profile(uuid, uuid, text, text, text, text[], boolean, text, uuid, uuid[], integer),
  public.save_staff_week(uuid, uuid, jsonb),
  public.save_roster_exception(uuid, uuid, date, text, uuid, time, time, time, time, text, integer),
  public.delete_roster_exception(uuid, integer),
  public.request_leave(uuid, text, date, date, text),
  public.decide_leave(uuid, text, text, integer),
  public.cancel_leave(uuid, integer)
to authenticated, service_role;
