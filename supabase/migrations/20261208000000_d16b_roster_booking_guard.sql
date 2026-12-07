-- D-16 (b): leave approval and roster changes that would leave upcoming bookings outside the person's
-- working time are refused, listing the booking times; staff cancel or rebook first. Forward-only.
--
-- Enforced on the tables the write paths use (leave_requests, staff_working_hours, roster_exceptions,
-- staff_profiles, staff_branches, branches), so decide_leave, save_staff_week, save_roster_exception,
-- delete_roster_exception, save_staff_profile and save_branch (suspension) are all covered without
-- duplicating their bodies:
--   * a BEFORE row trigger takes a per-person lock and records, once per person per transaction, the
--     bookings that were already outside working time (legacy data never blocks an unrelated edit);
--   * a deferred constraint trigger checks the final state at commit (once per person) and refuses
--     only new conflicts.
-- Bookings take the same per-person lock (shared) when they are created or moved, and a deferred check
-- re-tests them against the committed roster at commit, so a booking and a roster change racing each
-- other cannot both commit (the booking RPC's own window check reads the roster before any lock).
-- "Upcoming bookings" are confirmed / checked-in / in-service appointments that have not ended. The
-- test is the booking flow's own: the occupied interval (with buffers) must fit one working window of
-- the booking's branch on its local date (private.staff_working_windows).
-- Known limit: the snapshot is taken at the first guarded write, so a conflict created by another
-- transaction that commits in between is reported against this edit (rare; the edit can be retried
-- after the booking is dealt with).

-- Bookings of one person that are outside their working time now.
create function private.staff_booking_conflicts(p_staff_id uuid)
returns table (appointment_id uuid, branch_id uuid, starts_at timestamptz, ends_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select a.id, a.branch_id, a.starts_at, a.ends_at
    from public.appointments a
    join public.branches b on b.id = a.branch_id
   where a.staff_id = p_staff_id
     and a.status in ('confirmed', 'checked_in', 'in_service')
     and a.occupied_until > now()
     and not exists (
       select 1 from private.staff_working_windows(p_staff_id, (a.occupied_from at time zone b.time_zone)::date) w
        where w.branch_id = a.branch_id and w.starts_at <= a.occupied_from and w.ends_at >= a.occupied_until)
   order by a.starts_at;
$$;
revoke all on function private.staff_booking_conflicts(uuid) from public, anon, authenticated;

-- Transaction-local setting names for one person (custom settings need identifier characters only).
create function private.roster_guard_key(p_staff_id uuid, p_suffix text) returns text
language sql immutable set search_path = '' as $$
  select 'serviceops.rg_' || replace(p_staff_id::text, '-', '') || '_' || p_suffix;
$$;
revoke all on function private.roster_guard_key(uuid, text) from public, anon, authenticated;

-- Advisory lock key for one person's roster (exclusive for roster changes, shared for bookings).
create function private.roster_lock_key(p_staff_id uuid) returns bigint
language sql immutable set search_path = '' as $$
  select hashtextextended('roster:' || p_staff_id::text, 0);
$$;
revoke all on function private.roster_lock_key(uuid) from public, anon, authenticated;

-- The people a guarded row change can affect.
create function private.roster_guard_staff_ids(p_table text, p_old jsonb, p_new jsonb) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_table = 'branches' then
    return coalesce((select array_agg(distinct sb.staff_id) from public.staff_branches sb
                      where sb.branch_id = coalesce(p_new ->> 'id', p_old ->> 'id')::uuid), '{}');
  elsif p_table = 'staff_profiles' then
    return array_remove(array[coalesce(p_new ->> 'id', p_old ->> 'id')::uuid], null);
  end if;
  return coalesce((select array_agg(distinct s) from unnest(array[(p_old ->> 'staff_id')::uuid,
                                                                  (p_new ->> 'staff_id')::uuid]) s
                    where s is not null), '{}');
end;
$$;
revoke all on function private.roster_guard_staff_ids(text, jsonb, jsonb) from public, anon, authenticated;

-- BEFORE row: lock the person and remember the conflicts that existed before this transaction first
-- touched them.
create function private.roster_guard_snapshot() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_staff uuid;
  v_key text;
begin
  foreach v_staff in array private.roster_guard_staff_ids(tg_table_name,
      case when tg_op = 'INSERT' then null else to_jsonb(old) end,
      case when tg_op = 'DELETE' then null else to_jsonb(new) end) loop
    v_key := private.roster_guard_key(v_staff, 'before');
    if coalesce(current_setting(v_key, true), '') = '' then
      perform pg_advisory_xact_lock(private.roster_lock_key(v_staff));
      perform set_config(v_key, 'x' || coalesce((select string_agg(c.appointment_id::text, ',')
                                                   from private.staff_booking_conflicts(v_staff) c), ''), true);
    end if;
    -- A later write after a check (only possible when constraints are forced immediate) is re-checked.
    perform set_config(private.roster_guard_key(v_staff, 'checked'), '', true);
  end loop;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function private.roster_guard_snapshot() from public, anon, authenticated;

-- At commit: refuse if the person now has bookings outside working time that were inside before.
-- Deferred triggers run after the transaction's last write, so each person is checked once.
-- The detail lists times only: the caller may manage rosters without being allowed to see appointments.
create function private.roster_guard_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_staff uuid;
  v_before text;
  v_new jsonb;
begin
  foreach v_staff in array private.roster_guard_staff_ids(tg_table_name,
      case when tg_op = 'INSERT' then null else to_jsonb(old) end,
      case when tg_op = 'DELETE' then null else to_jsonb(new) end) loop
    continue when current_setting(private.roster_guard_key(v_staff, 'checked'), true) = 'y';
    perform set_config(private.roster_guard_key(v_staff, 'checked'), 'y', true);
    v_before := coalesce(nullif(current_setting(private.roster_guard_key(v_staff, 'before'), true), ''), 'x');
    select jsonb_agg(jsonb_build_object('starts_at', c.starts_at, 'ends_at', c.ends_at) order by c.starts_at)
      into v_new
      from private.staff_booking_conflicts(v_staff) c
     where not (c.appointment_id::text = any (string_to_array(substr(v_before, 2), ',')));
    if v_new is not null then
      raise exception 'booking_conflict' using errcode = 'P0001',
        detail = jsonb_build_object('count', jsonb_array_length(v_new),
                                    'bookings', (select jsonb_agg(e) from (select e from jsonb_array_elements(v_new) e limit 10) x))::text;
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function private.roster_guard_check() from public, anon, authenticated;

-- Leave: approving, or changing the dates of approved leave.
create trigger leave_requests_roster_guard_snapshot before update of status, starts_on, ends_on on public.leave_requests
  for each row when (new.status = 'approved') execute function private.roster_guard_snapshot();
create trigger leave_requests_roster_guard_snapshot_ins before insert on public.leave_requests
  for each row when (new.status = 'approved') execute function private.roster_guard_snapshot();
create constraint trigger leave_requests_roster_guard after insert or update of status, starts_on, ends_on on public.leave_requests
  deferrable initially deferred for each row when (new.status = 'approved')
  execute function private.roster_guard_check();

create trigger staff_working_hours_roster_guard_snapshot before insert or update or delete on public.staff_working_hours
  for each row execute function private.roster_guard_snapshot();
create constraint trigger staff_working_hours_roster_guard after insert or update or delete on public.staff_working_hours
  deferrable initially deferred for each row execute function private.roster_guard_check();

create trigger roster_exceptions_roster_guard_snapshot before insert or update or delete on public.roster_exceptions
  for each row execute function private.roster_guard_snapshot();
create constraint trigger roster_exceptions_roster_guard after insert or update or delete on public.roster_exceptions
  deferrable initially deferred for each row execute function private.roster_guard_check();

create trigger staff_profiles_roster_guard_snapshot before update of status on public.staff_profiles
  for each row when (new.status is distinct from old.status) execute function private.roster_guard_snapshot();
create constraint trigger staff_profiles_roster_guard after update of status on public.staff_profiles
  deferrable initially deferred for each row when (new.status is distinct from old.status)
  execute function private.roster_guard_check();

create trigger staff_branches_roster_guard_snapshot before update or delete on public.staff_branches
  for each row execute function private.roster_guard_snapshot();
create constraint trigger staff_branches_roster_guard after update or delete on public.staff_branches
  deferrable initially deferred for each row execute function private.roster_guard_check();

-- Suspending (or otherwise deactivating) a branch removes it from everyone's working windows.
create trigger branches_roster_guard_snapshot before update of status on public.branches
  for each row when (new.status is distinct from old.status) execute function private.roster_guard_snapshot();
create constraint trigger branches_roster_guard after update of status on public.branches
  deferrable initially deferred for each row when (new.status is distinct from old.status)
  execute function private.roster_guard_check();

-- Bookings: created or moved bookings wait for a concurrent roster change of the same person, then are
-- re-tested against the committed roster at commit. Status changes of existing bookings are untouched.
create function private.booking_roster_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock_shared(private.roster_lock_key(new.staff_id));
  return new;
end;
$$;
revoke all on function private.booking_roster_lock() from public, anon, authenticated;

create function private.booking_roster_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from private.staff_booking_conflicts(new.staff_id) c where c.appointment_id = new.id) then
    raise exception 'outside_staff_roster' using errcode = 'P0001';
  end if;
  return null;
end;
$$;
revoke all on function private.booking_roster_check() from public, anon, authenticated;

create trigger appointments_roster_lock before insert or update of staff_id, occupied_from, occupied_until
  on public.appointments for each row
  when (new.status in ('confirmed', 'checked_in', 'in_service'))
  execute function private.booking_roster_lock();
create constraint trigger appointments_roster_check after insert or update of staff_id, occupied_from, occupied_until
  on public.appointments deferrable initially deferred for each row
  when (new.status in ('confirmed', 'checked_in', 'in_service'))
  execute function private.booking_roster_check();
