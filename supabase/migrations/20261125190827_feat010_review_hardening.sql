-- FEAT-010 Stage 8 hardening (independent review findings 1–5 and nits; docs/features/FEAT-010/VERIFICATION.md).
-- Forward-only: 20261125182806_feat010_settings_branches.sql is unchanged.
--
-- Note on that migration: before adding tenants_settings_valid it DROPPED unknown or invalid keys from
-- existing tenants.settings (and reset objects that were still inconsistent to '{}' = defaults). This
-- migration normalises integral numbers written as 30.0 / 1e1 the same way before tightening the rule.

-- 1. service_role (and signed-in callers) can evaluate the pure helpers used by CHECK constraints ----
--    Without this, any insert/update of public.tenants by service_role failed with "permission denied"
--    (FEAT-008b provisioning will write tenants as service_role).
grant execute on function private.tenant_setting_keys(), private.tenant_settings_defaults(),
  private.jsonb_integer(jsonb), private.tenant_setting_value_ok(text, jsonb), private.tenant_settings_error(jsonb),
  private.is_medical_industry(text)
  to service_role, authenticated;

-- 2. Whole numbers only as JSON integers ('30', not '30.0' or '3e1'), so (settings ->> k)::int never fails.
create or replace function private.jsonb_integer(v jsonb) returns numeric
language plpgsql immutable set search_path = '' as $$
begin
  if v is null or jsonb_typeof(v) <> 'number' or v::text !~ '^-?[0-9]{1,9}$' then return null; end if;
  return (v::text)::numeric;
end;
$$;

-- Existing rows written as 30.0 / 1e1 become plain integers; anything else invalid is dropped as before.
update public.tenants t
   set settings = (select jsonb_object_agg(e.key,
                     case when jsonb_typeof(e.value) = 'number'
                               and (e.value::text)::numeric = trunc((e.value::text)::numeric)
                               and abs((e.value::text)::numeric) < 1000000000
                          then to_jsonb(((e.value::text)::numeric)::bigint) else e.value end)
                     from jsonb_each(t.settings) e)
 where t.settings <> '{}'::jsonb and private.tenant_settings_error(t.settings) is not null;
update public.tenants t
   set settings = coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(t.settings) e
                             where e.key = any (private.tenant_setting_keys())
                               and private.tenant_setting_value_ok(e.key, e.value)), '{}'::jsonb)
 where private.tenant_settings_error(t.settings) is not null;
update public.tenants set settings = '{}'::jsonb where private.tenant_settings_error(settings) is not null;

-- 3. Invisible formatting characters (bidi overrides, zero-width, soft hyphen, BOM) and control
--    characters are refused in every free-text field, matching the Zod CONTROL pattern.
create function private.has_hidden_chars(p text) returns boolean
language sql immutable set search_path = '' as $$
  select p is not null and p ~ '[[:cntrl:]­؜᠎​-‏‪-‮⁠-⁯﻿]';
$$;
revoke all on function private.has_hidden_chars(text) from public, anon;
grant execute on function private.has_hidden_chars(text) to service_role, authenticated;

alter table public.tenants
  add constraint tenants_address_visible check (not private.has_hidden_chars(address));
alter table public.branches
  add constraint branches_text_visible check (
    not private.has_hidden_chars(name) and not private.has_hidden_chars(city) and not private.has_hidden_chars(address));

-- 5. Names that could pass for the platform itself are reserved (D10-13).
create function private.is_reserved_business_name(p text) returns boolean
language sql immutable set search_path = '' as $$
  select lower(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')) like '%serviceops%';
$$;
revoke all on function private.is_reserved_business_name(text) from public, anon, authenticated;

-- Settings RPC: + hidden characters, reserved names, FOR NO KEY UPDATE --------------------------------
create or replace function public.update_business_settings(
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
begin
  if v_uid is null or not private.holds_org_permission(p_tenant_id, 'settings.manage') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  -- Counts successful saves only: a refusal rolls this back. Attempts (refusals included) are counted
  -- by the server action before the call (settings:attempt:<uid>), see D10-11.
  if not private.rate_limit_hit('settings.write:' || v_uid::text, 30, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  if v_name is null or length(v_name) not between 2 and 120 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if private.is_reserved_business_name(v_name) then
    raise exception 'business_name_reserved' using errcode = 'P0001';
  end if;
  if v_phone is not null and v_phone !~ '^[0-9+()\- ]{6,20}$' then
    raise exception 'invalid_phone' using errcode = 'P0001';
  end if;
  if v_email is not null and (length(v_email) > 254
      or v_email !~ '^[A-Za-z0-9._%+''-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$') then
    raise exception 'invalid_email' using errcode = 'P0001';
  end if;
  if v_address is not null and (length(v_address) not between 3 and 300 or private.has_hidden_chars(v_address)) then
    raise exception 'invalid_address' using errcode = 'P0001';
  end if;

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

  -- Everything above is checked without a lock; the version is checked again under the lock.
  select * into v_old from public.tenants where id = p_tenant_id for no key update;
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

  perform private.log_audit_event('settings.updated', p_tenant_id, 'tenant', p_tenant_id::text, 'success',
    jsonb_build_object(
      'before', jsonb_build_object('name', v_old.name, 'contact_phone', v_old.contact_phone,
        'contact_email', v_old.contact_email, 'address', v_old.address,
        'settings', private.tenant_settings_defaults() || v_old.settings),
      'after', jsonb_build_object('name', v_new.name, 'contact_phone', v_new.contact_phone,
        'contact_email', v_new.contact_email, 'address', v_new.address, 'settings', v_new.settings),
      'version', v_new.settings_version));
  return v_new.settings_version;
end;
$$;

-- Branch RPC: + hidden characters, FOR NO KEY UPDATE, a save without changes is a no-op -------------
create or replace function public.save_branch(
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
begin
  if v_uid is null or not private.holds_org_permission(p_tenant_id, 'branch.manage') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  -- Successful saves only (see update_business_settings); the server counts attempts.
  if not private.rate_limit_hit('branch.write:' || v_uid::text, 60, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  if v_name is null or length(v_name) not between 2 and 120 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if v_city is null or length(v_city) not between 2 and 80 then
    raise exception 'invalid_city' using errcode = 'P0001';
  end if;
  if v_address is not null and (length(v_address) > 300 or private.has_hidden_chars(v_address)) then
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
  if p_branch_id is null and p_status <> 'active' then
    raise exception 'invalid_status' using errcode = 'P0001';
  end if;

  -- Serialise branch changes per business (name uniqueness, cap, last-active guard). NO KEY UPDATE
  -- serialises these writers without blocking inserts that reference the tenant.
  perform 1 from public.tenants where id = p_tenant_id for no key update;

  if p_branch_id is null then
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

  select * into v_old from public.branches where id = p_branch_id and tenant_id = p_tenant_id for no key update;
  if not found then
    raise exception 'branch_not_found' using errcode = 'P0001';
  end if;
  if p_expected_version is null or p_expected_version <> v_old.version then
    raise exception 'version_conflict' using errcode = 'P0001';
  end if;
  -- Nothing changed: no new version, no audit event.
  if (v_old.name, v_old.city, v_old.address, v_old.phone, v_old.opens_at, v_old.closes_at, v_old.status)
     is not distinct from (v_name, v_city, v_address, v_phone, p_opens_at, p_closes_at, p_status) then
    return v_old.id;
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
    perform private.log_audit_event('branch.updated', p_tenant_id, 'branch', v_new.id::text, 'success',
      jsonb_build_object(
        'before', jsonb_build_object('name', v_old.name, 'city', v_old.city, 'address', v_old.address,
          'phone', v_old.phone, 'opens_at', v_old.opens_at, 'closes_at', v_old.closes_at),
        'after', jsonb_build_object('name', v_new.name, 'city', v_new.city, 'address', v_new.address,
          'phone', v_new.phone, 'opens_at', v_new.opens_at, 'closes_at', v_new.closes_at)));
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
