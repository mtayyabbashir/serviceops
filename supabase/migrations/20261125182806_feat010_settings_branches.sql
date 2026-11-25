-- FEAT-010: business settings & branches (docs/features/FEAT-010/TSD.md).
--
-- Rules after this migration (decisions D10-1 … D10-12 in docs/features/FEAT-010/REQUIREMENT.md):
--  * Business settings live in `tenants.settings` (jsonb). Only known keys with valid values are accepted;
--    the same rules are a CHECK constraint on the table and are mirrored by the Zod schema in
--    src/modules/settings/schema.ts (a unit test keeps the key lists identical).
--  * Business profile fields (contact phone/email, address) are typed columns on `tenants`.
--  * Settings, profile and branches change ONLY through the SECURITY DEFINER functions below, which
--    require `settings.manage` / `branch.manage` held business-wide (organization-scoped role), validate
--    every field, use optimistic versions, rate-limit and write audit events with before/after values.
--  * A business always keeps at least one active branch.
--  * New permission `branch.view` (branch-scoped): Branch Managers see their own branch on the Branches page.

-- 1. Permission catalogue addition ------------------------------------------------------------------
-- BEGIN PERMISSION CATALOGUE
insert into public.permissions (code, module, description, is_high_privilege, scope_kind) values
  ('branch.view',               'settings',     'View branch details',                                 false, 'branch');
-- END PERMISSION CATALOGUE

-- System roles are protected; this reviewed change grants the new code to the Business Admin (every
-- permission) and the Branch Manager (own branch). The trigger is disabled for these statements only.
alter table public.role_permissions disable trigger role_permissions_protect_system;
insert into public.role_permissions (role_id, permission_code)
select r.id, 'branch.view' from public.roles r
 where r.tenant_id is null and r.key in ('business_admin', 'branch_manager');
alter table public.role_permissions enable trigger role_permissions_protect_system;

-- 2. Settings validation (shared by the CHECK constraint and the update function) -------------------
-- BEGIN SETTINGS KEYS
create function private.tenant_setting_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    'default_opens_at', 'default_closes_at', 'slot_minutes', 'cancel_hours', 'lead_hours',
    'deposit_percent', 'require_deposit', 'allow_online', 'send_reminders', 'notifications',
    'default_daily_capacity', 'max_extra_patients', 'allow_extended_shifts'
  ]::text[];
$$;
-- END SETTINGS KEYS

-- Values used when a key is absent (prototype defaults for a new business).
create function private.tenant_settings_defaults() returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'default_opens_at', '09:00', 'default_closes_at', '20:00', 'slot_minutes', 30,
    'cancel_hours', 12, 'lead_hours', 1, 'deposit_percent', 0, 'require_deposit', false,
    'allow_online', true, 'send_reminders', true, 'notifications', true,
    'default_daily_capacity', 10, 'max_extra_patients', 5, 'allow_extended_shifts', false);
$$;

-- A JSON integer, or null when the value is not a whole number.
create function private.jsonb_integer(v jsonb) returns numeric
language plpgsql immutable set search_path = '' as $$
begin
  if v is null or jsonb_typeof(v) <> 'number' then return null; end if;
  if (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric) then return null; end if;
  return (v #>> '{}')::numeric;
end;
$$;

create function private.tenant_setting_value_ok(k text, v jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  n numeric;
begin
  if k in ('default_opens_at', 'default_closes_at') then
    return jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$';
  elsif k in ('require_deposit', 'allow_online', 'send_reminders', 'notifications', 'allow_extended_shifts') then
    return jsonb_typeof(v) = 'boolean';
  end if;
  n := private.jsonb_integer(v);
  if n is null then return false; end if;
  return case k
    when 'slot_minutes' then n in (10, 15, 20, 30, 45, 60)
    when 'cancel_hours' then n between 0 and 168
    when 'lead_hours' then n between 0 and 168
    when 'deposit_percent' then n between 0 and 100
    when 'default_daily_capacity' then n between 1 and 100
    when 'max_extra_patients' then n between 0 and 30          -- BR-WF-04
    else false
  end;
end;
$$;

-- First problem found in a settings object, as 'unknown_setting:<key>', 'invalid_setting:<key>',
-- 'invalid_hours' or 'deposit_percent_required'; null when valid. Missing keys take their defaults.
create function private.tenant_settings_error(s jsonb) returns text
language plpgsql immutable set search_path = '' as $$
declare
  k text;
  v jsonb;
  m jsonb;
begin
  if s is null or jsonb_typeof(s) <> 'object' then return 'invalid_settings'; end if;
  for k, v in select e.key, e.value from jsonb_each(s) e order by e.key loop
    if not (k = any (private.tenant_setting_keys())) then return 'unknown_setting:' || left(k, 60); end if;
    if not private.tenant_setting_value_ok(k, v) then return 'invalid_setting:' || k; end if;
  end loop;
  m := private.tenant_settings_defaults() || s;
  if (m ->> 'default_closes_at')::time <= (m ->> 'default_opens_at')::time then return 'invalid_hours'; end if;
  if (m ->> 'require_deposit')::boolean and (m ->> 'deposit_percent')::int < 1 then
    return 'deposit_percent_required';
  end if;
  return null;
end;
$$;

-- Healthcare businesses get the medical capacity controls (prototype isMedical()).
create function private.is_medical_industry(p_industry text) returns boolean
language sql immutable set search_path = '' as $$
  select lower(btrim(coalesce(p_industry, ''))) in
    ('dental clinic', 'aesthetic clinic', 'physiotherapy', 'medical clinic', 'diagnostic centre', 'healthcare');
$$;

revoke all on function private.tenant_setting_keys(), private.tenant_settings_defaults(), private.jsonb_integer(jsonb),
  private.tenant_setting_value_ok(text, jsonb), private.tenant_settings_error(jsonb), private.is_medical_industry(text)
  from public, anon, authenticated;

-- Existing rows: keep only known, individually valid keys; fall back to defaults if still inconsistent.
update public.tenants t
   set settings = coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(t.settings) e
                             where e.key = any (private.tenant_setting_keys())
                               and private.tenant_setting_value_ok(e.key, e.value)), '{}'::jsonb)
 where private.tenant_settings_error(t.settings) is not null;
update public.tenants set settings = '{}'::jsonb where private.tenant_settings_error(settings) is not null;

-- 3. Tenant profile columns and constraints ------------------------------------------------------
alter table public.tenants
  add column contact_phone text check (contact_phone is null or contact_phone ~ '^[0-9+()\- ]{6,20}$'),
  add column contact_email extensions.citext check (
    contact_email is null or (length(contact_email) <= 254
      and contact_email ~ '^[A-Za-z0-9._%+''-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$')),
  add column address text check (address is null or (length(address) between 3 and 300 and address !~ '[[:cntrl:]]')),
  add column settings_version integer not null default 1 check (settings_version > 0),
  add constraint tenants_settings_valid check (private.tenant_settings_error(settings) is null);

-- 4. Branch constraints ----------------------------------------------------------------------------
alter table public.branches
  add column version integer not null default 1 check (version > 0);
-- Names are unique per business regardless of case or extra spaces.
create unique index branches_tenant_name_ci_key
  on public.branches (tenant_id, lower(regexp_replace(btrim(name), '\s+', ' ', 'g')));

-- Branch writes go only through the audited functions below (D10-5).
revoke insert, update on public.branches from authenticated;
drop policy branches_insert on public.branches;
drop policy branches_update on public.branches;

-- 5. Helpers --------------------------------------------------------------------------------------
create function private.holds_org_permission(tenant uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select tenant is not null
     and exists (select 1 from private.org_tenant_ids_with_permission(perm) id where id = tenant);
$$;

-- Single-line text: trimmed, inner whitespace collapsed; null when it contains control characters.
create function private.clean_line(p text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p is null then null
    when p ~ '[[:cntrl:]\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]' then null
    else nullif(btrim(regexp_replace(p, '[[:space:]\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]+', ' ', 'g')), '')
  end;
$$;

revoke all on function private.holds_org_permission(uuid, text), private.clean_line(text)
  from public, anon, authenticated;

-- 6. RPC: update business profile and settings -----------------------------------------------------
create function public.update_business_settings(
  p_tenant_id uuid,
  p_name text,
  p_contact_phone text,
  p_contact_email text,
  p_address text,
  p_settings jsonb,
  p_expected_version integer
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text := private.clean_line(p_name);
  v_phone text := nullif(btrim(coalesce(p_contact_phone, '')), '');
  v_email text := nullif(btrim(coalesce(p_contact_email, '')), '');
  v_address text := nullif(btrim(coalesce(p_address, '')), '');
  v_err text;
  v_key text;
  v_old public.tenants;
  v_new public.tenants;
  v_before jsonb;
  v_after jsonb;
begin
  if v_uid is null or not private.holds_org_permission(p_tenant_id, 'settings.manage') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('settings.write:' || v_uid::text, 30, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  if v_name is null or length(v_name) not between 2 and 120 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if v_phone is not null and v_phone !~ '^[0-9+()\- ]{6,20}$' then
    raise exception 'invalid_phone' using errcode = 'P0001';
  end if;
  if v_email is not null and (length(v_email) > 254
      or v_email !~ '^[A-Za-z0-9._%+''-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$') then
    raise exception 'invalid_email' using errcode = 'P0001';
  end if;
  if v_address is not null and (length(v_address) not between 3 and 300 or v_address ~ '[[:cntrl:]]') then
    raise exception 'invalid_address' using errcode = 'P0001';
  end if;

  -- The full settings object is required: every known key, nothing else.
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' then
    raise exception 'invalid_settings' using errcode = 'P0001';
  end if;
  v_err := private.tenant_settings_error(p_settings);
  if v_err is not null then
    if position(':' in v_err) > 0 then
      raise exception '%', split_part(v_err, ':', 1) using errcode = 'P0001', detail = split_part(v_err, ':', 2);
    end if;
    raise exception '%', v_err using errcode = 'P0001';
  end if;
  foreach v_key in array private.tenant_setting_keys() loop
    if not (p_settings ? v_key) then
      raise exception 'settings_incomplete' using errcode = 'P0001', detail = v_key;
    end if;
  end loop;

  select * into v_old from public.tenants where id = p_tenant_id for update;
  if not found then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if (p_settings ->> 'allow_extended_shifts')::boolean and not private.is_medical_industry(v_old.industry) then
    raise exception 'extended_shifts_medical_only' using errcode = 'P0001';   -- BR-WF-02
  end if;
  if p_expected_version is null or p_expected_version <> v_old.settings_version then
    raise exception 'version_conflict' using errcode = 'P0001';
  end if;

  begin
    update public.tenants
       set name = v_name, contact_phone = v_phone, contact_email = v_email, address = v_address,
           settings = p_settings, settings_version = settings_version + 1
     where id = p_tenant_id
    returning * into v_new;
  exception when unique_violation then
    raise exception 'business_name_taken' using errcode = 'P0001';     -- BR-TN-01
  end;

  v_before := jsonb_build_object('name', v_old.name, 'contact_phone', v_old.contact_phone,
    'contact_email', v_old.contact_email, 'address', v_old.address,
    'settings', private.tenant_settings_defaults() || v_old.settings);
  v_after := jsonb_build_object('name', v_new.name, 'contact_phone', v_new.contact_phone,
    'contact_email', v_new.contact_email, 'address', v_new.address, 'settings', v_new.settings);
  perform private.log_audit_event('settings.updated', p_tenant_id, 'tenant', p_tenant_id::text, 'success',
    jsonb_build_object('before', v_before, 'after', v_after, 'version', v_new.settings_version));
  return v_new.settings_version;
end;
$$;

-- 7. RPC: create or edit a branch (status included, as in the prototype editor) ----------------------
create function public.save_branch(
  p_tenant_id uuid,
  p_branch_id uuid,
  p_name text,
  p_city text,
  p_address text,
  p_phone text,
  p_opens_at time,
  p_closes_at time,
  p_status text,
  p_expected_version integer
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text := private.clean_line(p_name);
  v_city text := private.clean_line(p_city);
  v_address text := nullif(btrim(coalesce(p_address, '')), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_old public.branches;
  v_new public.branches;
  v_fields jsonb;
begin
  if v_uid is null or not private.holds_org_permission(p_tenant_id, 'branch.manage') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('branch.write:' || v_uid::text, 60, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  if v_name is null or length(v_name) not between 2 and 120 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if v_city is null or length(v_city) not between 2 and 80 then
    raise exception 'invalid_city' using errcode = 'P0001';
  end if;
  if v_address is not null and (length(v_address) > 300 or v_address ~ '[[:cntrl:]]') then
    raise exception 'invalid_address' using errcode = 'P0001';
  end if;
  if v_phone is not null and v_phone !~ '^[0-9+()\- ]{6,20}$' then
    raise exception 'invalid_phone' using errcode = 'P0001';
  end if;
  if p_opens_at is null or p_closes_at is null or p_closes_at <= p_opens_at then
    raise exception 'invalid_hours' using errcode = 'P0001';     -- BR-WF-06
  end if;
  if p_status is null or p_status not in ('active', 'suspended') then
    raise exception 'invalid_status' using errcode = 'P0001';
  end if;

  -- Serialise branch changes per business (name uniqueness, branch cap, last-active guard).
  perform 1 from public.tenants where id = p_tenant_id for update;

  if p_branch_id is null then
    if p_status <> 'active' then
      raise exception 'invalid_status' using errcode = 'P0001';
    end if;
    if (select count(*) from public.branches where tenant_id = p_tenant_id) >= 100 then
      raise exception 'branch_limit_reached' using errcode = 'P0001';
    end if;
    begin
      insert into public.branches (tenant_id, name, city, address, phone, opens_at, closes_at, status)
      values (p_tenant_id, v_name, v_city, v_address, v_phone, p_opens_at, p_closes_at, 'active')
      returning * into v_new;
    exception when unique_violation then
      raise exception 'branch_name_taken' using errcode = 'P0001';
    end;
    perform private.log_audit_event('branch.created', p_tenant_id, 'branch', v_new.id::text, 'success',
      jsonb_build_object('after', jsonb_build_object('name', v_new.name, 'city', v_new.city, 'address', v_new.address,
        'phone', v_new.phone, 'opens_at', v_new.opens_at, 'closes_at', v_new.closes_at, 'status', v_new.status)));
    return v_new.id;
  end if;

  select * into v_old from public.branches where id = p_branch_id and tenant_id = p_tenant_id for update;
  if not found then
    raise exception 'branch_not_found' using errcode = 'P0001';
  end if;
  if p_expected_version is null or p_expected_version <> v_old.version then
    raise exception 'version_conflict' using errcode = 'P0001';
  end if;
  if v_old.status = 'active' and p_status = 'suspended' and not exists (
       select 1 from public.branches b
        where b.tenant_id = p_tenant_id and b.status = 'active' and b.id <> p_branch_id) then
    raise exception 'last_active_branch' using errcode = 'P0001';
  end if;

  begin
    update public.branches
       set name = v_name, city = v_city, address = v_address, phone = v_phone,
           opens_at = p_opens_at, closes_at = p_closes_at, status = p_status, version = version + 1
     where id = p_branch_id
    returning * into v_new;
  exception when unique_violation then
    raise exception 'branch_name_taken' using errcode = 'P0001';
  end;

  if (v_old.name, v_old.city, v_old.address, v_old.phone, v_old.opens_at, v_old.closes_at)
     is distinct from (v_new.name, v_new.city, v_new.address, v_new.phone, v_new.opens_at, v_new.closes_at) then
    v_fields := jsonb_build_object(
      'before', jsonb_build_object('name', v_old.name, 'city', v_old.city, 'address', v_old.address,
        'phone', v_old.phone, 'opens_at', v_old.opens_at, 'closes_at', v_old.closes_at),
      'after', jsonb_build_object('name', v_new.name, 'city', v_new.city, 'address', v_new.address,
        'phone', v_new.phone, 'opens_at', v_new.opens_at, 'closes_at', v_new.closes_at));
    perform private.log_audit_event('branch.updated', p_tenant_id, 'branch', v_new.id::text, 'success', v_fields);
  end if;
  if v_old.status <> v_new.status then
    perform private.log_audit_event(
      case when v_new.status = 'suspended' then 'branch.suspended' else 'branch.reactivated' end,
      p_tenant_id, 'branch', v_new.id::text, 'success',
      jsonb_build_object('before', jsonb_build_object('status', v_old.status),
                         'after', jsonb_build_object('status', v_new.status), 'name', v_new.name));
  end if;
  return v_new.id;
end;
$$;

-- 8. RPC: which branches does a permission cover for the caller in a business? ---------------------
-- Answers only about auth.uid(). organization_wide = held through an organization-scoped role (then
-- every branch, including suspended ones, is in scope); otherwise branch_ids lists the active branches.
create function public.my_branch_scope(p_tenant_id uuid, p_permission text)
returns table (organization_wide boolean, branch_ids uuid[])
language sql stable security definer set search_path = '' as $$
  select private.holds_org_permission(p_tenant_id, p_permission),
         coalesce((select array_agg(b.id order by b.name)
                     from public.branches b
                    where b.tenant_id = p_tenant_id
                      and b.id in (select private.branch_ids_with_permission(p_permission))), '{}');
$$;

revoke all on function public.update_business_settings(uuid, text, text, text, text, jsonb, integer),
  public.save_branch(uuid, uuid, text, text, text, text, time, time, text, integer),
  public.my_branch_scope(uuid, text) from public, anon;
grant execute on function public.update_business_settings(uuid, text, text, text, text, jsonb, integer),
  public.save_branch(uuid, uuid, text, text, text, text, time, time, text, integer),
  public.my_branch_scope(uuid, text) to authenticated, service_role;

comment on function public.update_business_settings(uuid, text, text, text, text, jsonb, integer) is
  'SECURITY DEFINER (FEAT-010): settings.manage held business-wide; validates every field and key; audited.';
comment on function public.save_branch(uuid, uuid, text, text, text, text, time, time, text, integer) is
  'SECURITY DEFINER (FEAT-010): branch.manage held business-wide; BR-WF-06, unique names, last-active guard; audited.';
comment on function public.my_branch_scope(uuid, text) is
  'SECURITY DEFINER (FEAT-010): answers only for auth.uid() which branches a permission covers.';
