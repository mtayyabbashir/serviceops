-- D-16 (b): leave approval and roster changes that would leave upcoming bookings outside the person's
-- working time are refused, listing the bookings; staff reassign or reschedule first. Forward-only.
--
-- Enforced on the tables every write path uses (leave_requests, staff_working_hours, roster_exceptions,
-- staff_profiles, staff_branches), so decide_leave, save_staff_week, save_roster_exception,
-- delete_roster_exception and save_staff_profile are all covered without duplicating their bodies:
--   * a BEFORE row trigger records, once per person per transaction, the bookings that were already
--     outside working time (legacy data never blocks an unrelated edit);
--   * a deferred constraint trigger checks the final state at commit and refuses only new conflicts.
-- "Upcoming bookings" are confirmed / checked-in / in-service appointments that have not ended. The
-- test is the booking flow's own: the occupied interval (with buffers) must fit one working window of
-- the booking's branch on its local date (private.staff_working_windows).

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

create function private.roster_guard_staff_ids(p_table text, p_old jsonb, p_new jsonb) returns uuid[]
language sql immutable set search_path = '' as $$
  select array_remove(array[
    case when p_table = 'staff_profiles' then (p_old ->> 'id')::uuid else (p_old ->> 'staff_id')::uuid end,
    case when p_table = 'staff_profiles' then (p_new ->> 'id')::uuid else (p_new ->> 'staff_id')::uuid end], null);
$$;
revoke all on function private.roster_guard_staff_ids(text, jsonb, jsonb) from public, anon, authenticated;

-- BEFORE row: remember the conflicts that existed before this transaction first touched the person.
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
      perform set_config(v_key, 'x' || coalesce((select string_agg(c.appointment_id::text, ',')
                                                   from private.staff_booking_conflicts(v_staff) c), ''), true);
    end if;
  end loop;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function private.roster_guard_snapshot() from public, anon, authenticated;

-- At commit: refuse if the person now has bookings outside working time that were inside before.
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
    v_before := coalesce(current_setting(private.roster_guard_key(v_staff, 'before'), true), 'x');
    select jsonb_agg(jsonb_build_object('id', c.appointment_id, 'branch_id', c.branch_id,
                                        'starts_at', c.starts_at, 'ends_at', c.ends_at) order by c.starts_at)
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

create trigger leave_requests_roster_guard_snapshot before update of status on public.leave_requests
  for each row when (new.status = 'approved' and old.status is distinct from 'approved')
  execute function private.roster_guard_snapshot();
create trigger leave_requests_roster_guard_snapshot_ins before insert on public.leave_requests
  for each row when (new.status = 'approved') execute function private.roster_guard_snapshot();
create constraint trigger leave_requests_roster_guard after insert or update of status on public.leave_requests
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
