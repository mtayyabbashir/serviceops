-- FEAT-011 Stage 8 review fixes (docs/features/FEAT-011/VERIFICATION.md).
--  M1  Only organization-wide holders create NEW categories / resource types (D11-15); branch-scoped
--      managers pick existing ones. Caps count referenced labels, and orphaned labels are removed after
--      every catalogue write, so junk labels cannot lock a business out.
--  m1  Names and texts refuse control and invisible/bidi characters (RPC checks + CHECK constraints).
--  m5  Audit before/after includes category, description and buffers.
--  m6  Caps are also checked when an archived service / retired resource becomes live again.
--  m7  New offerings and new/moved resources must be at an ACTIVE branch (D11-16).
--  Nits: normalisation after the permission check with length caps first; no re-audit when removing an
--  already-archived service; retired→active audited as resource.restored; concurrent duplicate names
--  map to *_name_taken instead of a raw unique violation.

-- m1: text guard --------------------------------------------------------------------------------------
-- False when the text contains C0/DEL control characters (multi-line texts may keep tab/LF/CR) or
-- invisible / bidirectional formatting characters that make look-alike duplicates possible.
create function private.catalog_text_ok(t text, multiline boolean default false) returns boolean
language sql immutable set search_path = '' as $$
  select t is null or t !~ (case when multiline
    then '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f­؜᠎​-‏‪-‮⁠-⁯﻿]'
    else '[\x01-\x1f\x7f­؜᠎​-‏‪-‮⁠-⁯﻿]' end);
$$;
revoke all on function private.catalog_text_ok(text, boolean) from public, anon;
grant execute on function private.catalog_text_ok(text, boolean) to authenticated, service_role;

alter table public.service_categories add constraint service_categories_name_clean check (private.catalog_text_ok(name));
alter table public.resource_types add constraint resource_types_name_clean check (private.catalog_text_ok(name));
alter table public.services add constraint services_text_clean
  check (private.catalog_text_ok(name) and private.catalog_text_ok(description, true));
alter table public.resources add constraint resources_text_clean
  check (private.catalog_text_ok(name) and private.catalog_text_ok(notes, true));

-- Normalises a single-line name: refuses oversize input before any regex work, collapses whitespace,
-- checks length and characters. Raises p_error_key on failure.
create function private.catalog_clean_name(p_value text, p_min integer, p_max integer, p_error_key text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v text;
begin
  if p_value is null or length(p_value) > p_max * 4 then
    raise exception '%', p_error_key using errcode = 'P0001';
  end if;
  v := btrim(regexp_replace(p_value, '\s+', ' ', 'g'));
  if length(v) not between p_min and p_max or not private.catalog_text_ok(v) then
    raise exception '%', p_error_key using errcode = 'P0001';
  end if;
  return v;
end;
$$;
revoke all on function private.catalog_clean_name(text, integer, integer, text) from public, anon, authenticated;

-- M1: labels ------------------------------------------------------------------------------------------
drop function private.catalog_category_id(uuid, text);
drop function private.catalog_resource_type_id(uuid, text);

create function private.catalog_category_id(p_tenant_id uuid, p_name text, p_may_create boolean) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_name text := private.catalog_clean_name(p_name, 2, 40, 'invalid_category');
  v_id uuid;
begin
  select id into v_id from public.service_categories
   where tenant_id = p_tenant_id and lower(btrim(name)) = lower(v_name) for key share;
  if found then
    return v_id;
  end if;
  if not p_may_create then
    raise exception 'category_unknown' using errcode = 'P0001';
  end if;
  -- Only labels in use count (orphans are purged after each write).
  if (select count(*) from public.service_categories c where c.tenant_id = p_tenant_id
        and exists (select 1 from public.services s where s.category_id = c.id)) >= 100 then
    raise exception 'category_limit_reached' using errcode = 'P0001';
  end if;
  insert into public.service_categories (tenant_id, name) values (p_tenant_id, v_name)
  on conflict (tenant_id, lower(btrim(name))) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.service_categories
     where tenant_id = p_tenant_id and lower(btrim(name)) = lower(v_name);
  end if;
  return v_id;
end;
$$;

create function private.catalog_resource_type_id(p_tenant_id uuid, p_name text, p_may_create boolean) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_name text := private.catalog_clean_name(p_name, 2, 40, 'invalid_resource_type');
  v_id uuid;
begin
  select id into v_id from public.resource_types
   where tenant_id = p_tenant_id and lower(btrim(name)) = lower(v_name) for key share;
  if found then
    return v_id;
  end if;
  if not p_may_create then
    raise exception 'resource_type_unknown' using errcode = 'P0001';
  end if;
  if (select count(*) from public.resource_types t where t.tenant_id = p_tenant_id
        and (exists (select 1 from public.resources r where r.resource_type_id = t.id)
             or exists (select 1 from public.service_resource_requirements q where q.resource_type_id = t.id))) >= 50 then
    raise exception 'resource_type_limit_reached' using errcode = 'P0001';
  end if;
  insert into public.resource_types (tenant_id, name) values (p_tenant_id, v_name)
  on conflict (tenant_id, lower(btrim(name))) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.resource_types
     where tenant_id = p_tenant_id and lower(btrim(name)) = lower(v_name);
  end if;
  return v_id;
end;
$$;

-- Removes categories no service uses and resource types no resource or service uses.
create function private.catalog_purge_orphans(p_tenant_id uuid) returns void
language sql set search_path = '' as $$
  delete from public.service_categories c
   where c.tenant_id = p_tenant_id
     and not exists (select 1 from public.services s where s.category_id = c.id);
  delete from public.resource_types t
   where t.tenant_id = p_tenant_id
     and not exists (select 1 from public.resources r where r.resource_type_id = t.id)
     and not exists (select 1 from public.service_resource_requirements q where q.resource_type_id = t.id);
$$;
revoke all on function private.catalog_category_id(uuid, text, boolean), private.catalog_resource_type_id(uuid, text, boolean),
  private.catalog_purge_orphans(uuid) from public, anon, authenticated;

-- my_catalog_access: also reports whether the caller may create new labels (UI convenience) -----------
drop function public.my_catalog_access(uuid);
create function public.my_catalog_access(p_tenant_id uuid)
returns table (service_branch_ids uuid[], resource_branch_ids uuid[], service_labels_org boolean, resource_labels_org boolean)
language sql stable security definer set search_path = '' as $$
  select
    coalesce((select array_agg(b.id order by b.name) from public.branches b
               where b.tenant_id = p_tenant_id
                 and private.can_manage_catalog_branch(p_tenant_id, b.id, 'service.manage')), '{}'),
    coalesce((select array_agg(b.id order by b.name) from public.branches b
               where b.tenant_id = p_tenant_id
                 and private.can_manage_catalog_branch(p_tenant_id, b.id, 'resource.manage')), '{}'),
    p_tenant_id in (select private.org_tenant_ids_with_permission('service.manage')),
    p_tenant_id in (select private.org_tenant_ids_with_permission('resource.manage'));
$$;
revoke all on function public.my_catalog_access(uuid) from public, anon;
grant execute on function public.my_catalog_access(uuid) to authenticated, service_role;
comment on function public.my_catalog_access(uuid) is
  'SECURITY DEFINER (FEAT-011): branches where the caller may manage services / resources and whether they may create labels; answers only about auth.uid().';

-- save_service ------------------------------------------------------------------------------------------
create or replace function public.save_service(
  p_tenant_id uuid,
  p_service_id uuid,
  p_name text,
  p_category text,
  p_description text,
  p_duration_minutes integer,
  p_buffer_before_minutes integer,
  p_buffer_after_minutes integer,
  p_price_paisa bigint,
  p_deposit_paisa bigint,
  p_online_bookable boolean,
  p_status text,
  p_branch_ids uuid[],
  p_resource_types text[],
  p_expected_version integer
) returns public.services
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_desc text;
  v_deposit bigint := nullif(p_deposit_paisa, 0);
  v_org boolean;
  v_branches uuid[];
  v_old_branches uuid[] := '{}';
  v_type_names text[] := '{}';
  v_type_ids uuid[] := '{}';
  v_old_types text[] := '{}';
  v_old_category text;
  v_category uuid;
  v_old public.services;
  v_svc public.services;
  v_action text;
  v_b uuid;
  v_t text;
begin
  if v_uid is null or p_tenant_id is null or not private.has_permission(p_tenant_id, 'service.manage') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('catalog.write:' || v_uid::text, 300, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  v_org := p_tenant_id in (select private.org_tenant_ids_with_permission('service.manage'));

  v_name := private.catalog_clean_name(p_name, 2, 80, 'invalid_name');
  if p_description is not null and length(p_description) > 2000 then
    raise exception 'invalid_description' using errcode = 'P0001';
  end if;
  v_desc := nullif(btrim(coalesce(p_description, '')), '');
  if v_desc is not null and (length(v_desc) > 500 or not private.catalog_text_ok(v_desc, true)) then
    raise exception 'invalid_description' using errcode = 'P0001';
  end if;
  if p_duration_minutes is null or p_duration_minutes not between 5 and 600 or p_duration_minutes % 5 <> 0 then
    raise exception 'invalid_duration' using errcode = 'P0001';
  end if;
  if p_buffer_before_minutes is null or p_buffer_before_minutes not between 0 and 120 or p_buffer_before_minutes % 5 <> 0
     or p_buffer_after_minutes is null or p_buffer_after_minutes not between 0 and 120 or p_buffer_after_minutes % 5 <> 0 then
    raise exception 'invalid_buffer' using errcode = 'P0001';
  end if;
  if p_price_paisa is null or p_price_paisa not between 0 and 1000000000 then
    raise exception 'invalid_price' using errcode = 'P0001';
  end if;
  if v_deposit is not null and (v_deposit < 0 or v_deposit > p_price_paisa) then
    raise exception 'invalid_deposit' using errcode = 'P0001';
  end if;
  if p_online_bookable is null or p_status is null or p_status not in ('active', 'archived') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if cardinality(coalesce(p_branch_ids, '{}')) > 200 or cardinality(coalesce(p_resource_types, '{}')) > 20 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(distinct b), '{}') into v_branches from unnest(coalesce(p_branch_ids, '{}')) b;
  if cardinality(v_branches) = 0 then
    raise exception 'branches_required' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(v_branches) b
              where b is null or not exists (select 1 from public.branches x where x.id = b and x.tenant_id = p_tenant_id)) then
    raise exception 'invalid_branch' using errcode = 'P0001';
  end if;
  foreach v_t in array coalesce(p_resource_types, '{}') loop
    if btrim(coalesce(v_t, '')) <> '' then
      v_t := private.catalog_clean_name(v_t, 2, 40, 'invalid_resource_type');
      if not exists (select 1 from unnest(v_type_names) x where lower(x) = lower(v_t)) then
        v_type_names := v_type_names || v_t;  -- first spelling wins
      end if;
    end if;
  end loop;
  if cardinality(v_type_names) > 5 then
    raise exception 'invalid_resource_type' using errcode = 'P0001';
  end if;

  if p_service_id is not null then
    select * into v_old from public.services where id = p_service_id for update;
    if not found or v_old.tenant_id <> p_tenant_id then
      raise exception 'not_found' using errcode = 'P0001';
    end if;
    if p_expected_version is null or v_old.version <> p_expected_version then
      raise exception 'version_conflict' using errcode = 'P0001';
    end if;
    select coalesce(array_agg(branch_id), '{}') into v_old_branches
      from public.service_branches where service_id = v_old.id;
    select coalesce(array_agg(rt.name order by rt.name), '{}') into v_old_types
      from public.service_resource_requirements r join public.resource_types rt on rt.id = r.resource_type_id
     where r.service_id = v_old.id;
    select name into v_old_category from public.service_categories where id = v_old.category_id;
  end if;

  -- m6: the cap applies whenever a service becomes (or is created) active.
  if p_status = 'active' and (p_service_id is null or v_old.status <> 'active')
     and (select count(*) from public.services s where s.tenant_id = p_tenant_id and s.status = 'active') >= 500 then
    raise exception 'service_limit_reached' using errcode = 'P0001';
  end if;

  -- D11-3: every branch before and after must be within the caller's scope.
  foreach v_b in array (v_branches || v_old_branches) loop
    if not private.can_manage_catalog_branch(p_tenant_id, v_b, 'service.manage') then
      raise exception 'branch_forbidden' using errcode = 'P0001';
    end if;
  end loop;
  -- D11-16: a branch can only be ADDED while it is active.
  if exists (select 1 from public.branches x where x.id = any (v_branches) and not (x.id = any (v_old_branches))
              and x.status <> 'active') then
    raise exception 'branch_suspended' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.services s where s.tenant_id = p_tenant_id
              and lower(btrim(s.name)) = lower(v_name) and s.id is distinct from p_service_id) then
    raise exception 'service_name_taken' using errcode = 'P0001';
  end if;

  v_category := private.catalog_category_id(p_tenant_id, p_category, v_org);
  foreach v_t in array v_type_names loop
    v_type_ids := v_type_ids || private.catalog_resource_type_id(p_tenant_id, v_t, v_org);
  end loop;

  begin
    if p_service_id is null then
      insert into public.services (tenant_id, category_id, name, description, duration_minutes, buffer_before_minutes,
                                   buffer_after_minutes, price_paisa, deposit_paisa, online_bookable, status, created_by)
      values (p_tenant_id, v_category, v_name, v_desc, p_duration_minutes, p_buffer_before_minutes,
              p_buffer_after_minutes, p_price_paisa, v_deposit, p_online_bookable, p_status, v_uid)
      returning * into v_svc;
    else
      update public.services
         set category_id = v_category, name = v_name, description = v_desc, duration_minutes = p_duration_minutes,
             buffer_before_minutes = p_buffer_before_minutes, buffer_after_minutes = p_buffer_after_minutes,
             price_paisa = p_price_paisa, deposit_paisa = v_deposit, online_bookable = p_online_bookable,
             status = p_status, version = v_old.version + 1
       where id = v_old.id
      returning * into v_svc;
    end if;
  exception when unique_violation then
    raise exception 'service_name_taken' using errcode = 'P0001';
  end;

  delete from public.service_branches where service_id = v_svc.id and not (branch_id = any (v_branches));
  insert into public.service_branches (tenant_id, service_id, branch_id)
  select p_tenant_id, v_svc.id, b from unnest(v_branches) b
  on conflict do nothing;

  delete from public.service_resource_requirements where service_id = v_svc.id and not (resource_type_id = any (v_type_ids));
  insert into public.service_resource_requirements (tenant_id, service_id, resource_type_id)
  select p_tenant_id, v_svc.id, t from unnest(v_type_ids) t
  on conflict do nothing;

  perform private.catalog_purge_orphans(p_tenant_id);

  v_action := case
    when p_service_id is null then 'service.created'
    when v_old.status = 'active' and p_status = 'archived' then 'service.archived'
    when v_old.status = 'archived' and p_status = 'active' then 'service.restored'
    else 'service.updated' end;
  perform private.log_audit_event(
    v_action, p_tenant_id, 'service', v_svc.id::text, 'success',
    jsonb_build_object(
      'name', v_svc.name, 'category', (select name from public.service_categories where id = v_svc.category_id),
      'description', v_svc.description, 'price_paisa', v_svc.price_paisa, 'deposit_paisa', v_svc.deposit_paisa,
      'duration_minutes', v_svc.duration_minutes, 'buffer_before_minutes', v_svc.buffer_before_minutes,
      'buffer_after_minutes', v_svc.buffer_after_minutes, 'status', v_svc.status,
      'online_bookable', v_svc.online_bookable, 'branch_ids', to_jsonb(v_branches), 'resource_types', to_jsonb(v_type_names),
      'previous', case when p_service_id is null then null else jsonb_build_object(
        'name', v_old.name, 'category', v_old_category, 'description', v_old.description,
        'price_paisa', v_old.price_paisa, 'deposit_paisa', v_old.deposit_paisa,
        'duration_minutes', v_old.duration_minutes, 'buffer_before_minutes', v_old.buffer_before_minutes,
        'buffer_after_minutes', v_old.buffer_after_minutes, 'status', v_old.status,
        'online_bookable', v_old.online_bookable, 'branch_ids', to_jsonb(v_old_branches),
        'resource_types', to_jsonb(v_old_types)) end));
  return v_svc;
end;
$$;

-- remove_service ----------------------------------------------------------------------------------------
create or replace function public.remove_service(p_service_id uuid, p_expected_version integer)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_old public.services;
  v_b uuid;
begin
  if v_uid is null or p_service_id is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select * into v_old from public.services where id = p_service_id for update;
  if not found or not private.has_permission(v_old.tenant_id, 'service.manage') then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('catalog.write:' || v_uid::text, 300, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if p_expected_version is null or v_old.version <> p_expected_version then
    raise exception 'version_conflict' using errcode = 'P0001';
  end if;
  for v_b in select branch_id from public.service_branches where service_id = v_old.id loop
    if not private.can_manage_catalog_branch(v_old.tenant_id, v_b, 'service.manage') then
      raise exception 'branch_forbidden' using errcode = 'P0001';
    end if;
  end loop;

  if private.service_reference_count(v_old.id) > 0 then
    if v_old.status <> 'archived' then
      update public.services set status = 'archived', version = version + 1 where id = v_old.id;
      perform private.log_audit_event('service.archived', v_old.tenant_id, 'service', v_old.id::text, 'success',
        jsonb_build_object('name', v_old.name, 'reason', 'referenced'));
    end if;
    return 'archived';
  end if;
  delete from public.services where id = v_old.id;
  perform private.catalog_purge_orphans(v_old.tenant_id);
  perform private.log_audit_event('service.deleted', v_old.tenant_id, 'service', v_old.id::text, 'success',
    jsonb_build_object('name', v_old.name, 'price_paisa', v_old.price_paisa, 'status', v_old.status));
  return 'deleted';
end;
$$;

-- save_resource -----------------------------------------------------------------------------------------
create or replace function public.save_resource(
  p_tenant_id uuid,
  p_resource_id uuid,
  p_branch_id uuid,
  p_name text,
  p_resource_type text,
  p_capacity integer,
  p_status text,
  p_notes text,
  p_expected_version integer
) returns public.resources
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_notes text;
  v_type uuid;
  v_old public.resources;
  v_res public.resources;
  v_type_name text;
  v_old_type_name text;
begin
  if v_uid is null or p_tenant_id is null or p_branch_id is null
     or not private.can_manage_catalog_branch(p_tenant_id, p_branch_id, 'resource.manage') then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('catalog.write:' || v_uid::text, 300, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  v_name := private.catalog_clean_name(p_name, 2, 60, 'invalid_name');
  if p_capacity is null or p_capacity not between 1 and 50 then
    raise exception 'invalid_capacity' using errcode = 'P0001';
  end if;
  if p_status is null or p_status not in ('active', 'maintenance', 'retired') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if p_notes is not null and length(p_notes) > 2000 then
    raise exception 'invalid_notes' using errcode = 'P0001';
  end if;
  v_notes := nullif(btrim(coalesce(p_notes, '')), '');
  if v_notes is not null and (length(v_notes) > 500 or not private.catalog_text_ok(v_notes, true)) then
    raise exception 'invalid_notes' using errcode = 'P0001';
  end if;

  if p_resource_id is not null then
    select * into v_old from public.resources where id = p_resource_id for update;
    if not found or v_old.tenant_id <> p_tenant_id
       or not private.can_manage_catalog_branch(p_tenant_id, v_old.branch_id, 'resource.manage') then
      raise exception 'not_found' using errcode = 'P0001';
    end if;
    if p_expected_version is null or v_old.version <> p_expected_version then
      raise exception 'version_conflict' using errcode = 'P0001';
    end if;
    select name into v_old_type_name from public.resource_types where id = v_old.resource_type_id;
  end if;

  -- D11-16: creating in, or moving to, a suspended branch is refused.
  if (p_resource_id is null or v_old.branch_id <> p_branch_id)
     and exists (select 1 from public.branches b where b.id = p_branch_id and b.status <> 'active') then
    raise exception 'branch_suspended' using errcode = 'P0001';
  end if;
  -- m6: the cap applies whenever a resource is created live or leaves "retired".
  if p_status <> 'retired' and (p_resource_id is null or v_old.status = 'retired')
     and (select count(*) from public.resources r where r.tenant_id = p_tenant_id and r.status <> 'retired') >= 300 then
    raise exception 'resource_limit_reached' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.resources r where r.tenant_id = p_tenant_id and r.branch_id = p_branch_id
              and lower(btrim(r.name)) = lower(v_name) and r.id is distinct from p_resource_id) then
    raise exception 'resource_name_taken' using errcode = 'P0001';
  end if;
  v_type := private.catalog_resource_type_id(p_tenant_id, p_resource_type,
    p_tenant_id in (select private.org_tenant_ids_with_permission('resource.manage')));
  select name into v_type_name from public.resource_types where id = v_type;

  begin
    if p_resource_id is null then
      insert into public.resources (tenant_id, branch_id, resource_type_id, name, capacity, status, notes, created_by)
      values (p_tenant_id, p_branch_id, v_type, v_name, p_capacity, p_status, v_notes, v_uid)
      returning * into v_res;
    else
      update public.resources
         set branch_id = p_branch_id, resource_type_id = v_type, name = v_name, capacity = p_capacity,
             status = p_status, notes = v_notes, version = v_old.version + 1
       where id = v_old.id
      returning * into v_res;
    end if;
  exception when unique_violation then
    raise exception 'resource_name_taken' using errcode = 'P0001';
  end;

  perform private.catalog_purge_orphans(p_tenant_id);

  perform private.log_audit_event(
    case when p_resource_id is null then 'resource.created'
         when v_old.status <> 'retired' and p_status = 'retired' then 'resource.retired'
         when v_old.status = 'retired' and p_status <> 'retired' then 'resource.restored'
         else 'resource.updated' end,
    p_tenant_id, 'resource', v_res.id::text, 'success',
    jsonb_build_object(
      'name', v_res.name, 'branch_id', v_res.branch_id, 'type', v_type_name, 'capacity', v_res.capacity,
      'status', v_res.status, 'notes', v_res.notes,
      'previous', case when p_resource_id is null then null else jsonb_build_object(
        'name', v_old.name, 'branch_id', v_old.branch_id, 'type', v_old_type_name, 'capacity', v_old.capacity,
        'status', v_old.status, 'notes', v_old.notes) end));
  return v_res;
end;
$$;

-- remove_resource ---------------------------------------------------------------------------------------
create or replace function public.remove_resource(p_resource_id uuid, p_expected_version integer)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_old public.resources;
begin
  if v_uid is null or p_resource_id is null then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;
  select * into v_old from public.resources where id = p_resource_id for update;
  if not found or not private.can_manage_catalog_branch(v_old.tenant_id, v_old.branch_id, 'resource.manage') then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not private.rate_limit_hit('catalog.write:' || v_uid::text, 300, 3600) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if p_expected_version is null or v_old.version <> p_expected_version then
    raise exception 'version_conflict' using errcode = 'P0001';
  end if;

  if private.resource_reference_count(v_old.id) > 0 then
    if v_old.status <> 'retired' then
      update public.resources set status = 'retired', version = version + 1 where id = v_old.id;
      perform private.log_audit_event('resource.retired', v_old.tenant_id, 'resource', v_old.id::text, 'success',
        jsonb_build_object('name', v_old.name, 'branch_id', v_old.branch_id, 'reason', 'referenced'));
    end if;
    return 'retired';
  end if;
  delete from public.resources where id = v_old.id;
  perform private.catalog_purge_orphans(v_old.tenant_id);
  perform private.log_audit_event('resource.deleted', v_old.tenant_id, 'resource', v_old.id::text, 'success',
    jsonb_build_object('name', v_old.name, 'branch_id', v_old.branch_id, 'status', v_old.status));
  return 'deleted';
end;
$$;

comment on function private.catalog_text_ok(text, boolean) is
  'FEAT-011 (review m1): refuses control and invisible/bidi formatting characters in catalogue texts.';
comment on function private.catalog_purge_orphans(uuid) is
  'FEAT-011 (review M1): removes unused categories and resource types after catalogue writes.';
