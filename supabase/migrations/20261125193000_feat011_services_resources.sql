-- FEAT-011 Services & resources (docs/features/FEAT-011/TSD.md).
--
-- Catalogue tables are business-wide (PERMISSIONS.md scope semantics): any active member may read
-- services, categories, branch offerings, resource types and requirements (prices included). Resources
-- belong to a branch and are visible only in branches where the reader holds a role (an organization
-- role covers every branch).
--
-- Writes: the tables keep NO write privileges for API roles. The SECURITY DEFINER functions below are
-- the reviewed write path, because every write must be audited (private.log_audit_event is service-role
-- only) and several touch more than one row (service + offerings + requirements). Each function derives
-- the tenant from the stored row or verifies the caller's membership through the MFA-aware helpers,
-- checks service.manage / resource.manage with branch scope, validates input, applies optimistic
-- versioning and a per-user rate limit, and writes an audit event in the same transaction.
-- Errors use SQLSTATE P0001 with a stable message key that the app maps to text.

-- Tables ---------------------------------------------------------------------------------------------

create table public.service_categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  name text not null check (length(btrim(name)) between 2 and 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create unique index service_categories_tenant_name_unique on public.service_categories (tenant_id, lower(btrim(name)));
create trigger service_categories_updated_at before update on public.service_categories
  for each row execute function private.set_updated_at();

create table public.services (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  category_id uuid not null,
  name text not null check (length(btrim(name)) between 2 and 80),
  description text check (description is null or length(description) <= 500),
  -- D11-4: 5–600 minutes in 5-minute steps; buffers 0–120 minutes in 5-minute steps.
  duration_minutes integer not null check (duration_minutes between 5 and 600 and duration_minutes % 5 = 0),
  buffer_before_minutes integer not null default 0
    check (buffer_before_minutes between 0 and 120 and buffer_before_minutes % 5 = 0),
  buffer_after_minutes integer not null default 0
    check (buffer_after_minutes between 0 and 120 and buffer_after_minutes % 5 = 0),
  -- Money is bigint paisa (BR-PY-07). Upper bound Rs 10,000,000 (D11-5).
  price_paisa bigint not null check (price_paisa between 0 and 1000000000),
  deposit_paisa bigint check (deposit_paisa is null or (deposit_paisa > 0 and deposit_paisa <= price_paisa)),
  currency char(3) not null default 'PKR' check (currency = 'PKR'),
  online_bookable boolean not null default true,
  status text not null default 'active' check (status in ('active', 'archived')),
  version integer not null default 1,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, category_id) references public.service_categories (tenant_id, id)
);
create unique index services_tenant_name_unique on public.services (tenant_id, lower(btrim(name)));
create index services_tenant_status_idx on public.services (tenant_id, status);
create index services_category_idx on public.services (tenant_id, category_id);
create trigger services_updated_at before update on public.services
  for each row execute function private.set_updated_at();

-- Which branches offer a service (D11-2: no per-branch price override; the prototype has none).
create table public.service_branches (
  tenant_id uuid not null,
  service_id uuid not null,
  branch_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (service_id, branch_id),
  foreign key (tenant_id, service_id) references public.services (tenant_id, id) on delete cascade,
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id)
);
create index service_branches_branch_idx on public.service_branches (tenant_id, branch_id);

create table public.resource_types (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  name text not null check (length(btrim(name)) between 2 and 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create unique index resource_types_tenant_name_unique on public.resource_types (tenant_id, lower(btrim(name)));
create trigger resource_types_updated_at before update on public.resource_types
  for each row execute function private.set_updated_at();

-- Resource types a service needs for its whole interval (BR-BK-07; consumed by FEAT-014 availability).
create table public.service_resource_requirements (
  tenant_id uuid not null,
  service_id uuid not null,
  resource_type_id uuid not null,
  quantity integer not null default 1 check (quantity between 1 and 10),
  created_at timestamptz not null default now(),
  primary key (service_id, resource_type_id),
  foreign key (tenant_id, service_id) references public.services (tenant_id, id) on delete cascade,
  foreign key (tenant_id, resource_type_id) references public.resource_types (tenant_id, id)
);
create index service_resource_requirements_type_idx on public.service_resource_requirements (tenant_id, resource_type_id);

create table public.resources (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  branch_id uuid not null,
  resource_type_id uuid not null,
  name text not null check (length(btrim(name)) between 2 and 60),
  capacity integer not null default 1 check (capacity between 1 and 50),
  -- Maintenance and retired resources are unavailable for booking (BR-BK-07).
  status text not null default 'active' check (status in ('active', 'maintenance', 'retired')),
  notes text check (notes is null or length(notes) <= 500),
  version integer not null default 1,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id),
  foreign key (tenant_id, resource_type_id) references public.resource_types (tenant_id, id)
);
create unique index resources_branch_name_unique on public.resources (tenant_id, branch_id, lower(btrim(name)));
create index resources_branch_status_idx on public.resources (tenant_id, branch_id, status);
create index resources_type_idx on public.resources (tenant_id, resource_type_id);
create trigger resources_updated_at before update on public.resources
  for each row execute function private.set_updated_at();

-- Privileges: read through RLS only; every write goes through the functions below -------------------
revoke insert, update, delete, truncate, references, trigger on
  public.service_categories, public.services, public.service_branches, public.resource_types,
  public.service_resource_requirements, public.resources
from authenticated;
revoke all on
  public.service_categories, public.services, public.service_branches, public.resource_types,
  public.service_resource_requirements, public.resources
from anon;

-- Helpers ----------------------------------------------------------------------------------------------

-- Branches in which the caller holds any active role: every branch of a business where they hold an
-- organization-scoped role, plus the active branch of each branch-scoped role. Used for resource
-- visibility (D11-6). Definer for the same reason as the FEAT-002 helpers (reads RLS-protected tables).
create function private.catalog_visible_branch_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select b.id
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id and mr.branch_id is null
    join public.roles r on r.id = mr.role_id and r.status = 'active' and r.scope = 'organization'
                       and (r.tenant_id is null or r.tenant_id = m.tenant_id)
    join public.branches b on b.tenant_id = m.tenant_id
   where m.user_id = auth.uid()
     and m.status = 'active'
     and t.status in ('trial', 'active')
     and private.mfa_satisfied()
  union
  select b.id
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    join public.membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
    join public.roles r on r.id = mr.role_id and r.status = 'active'
                       and (r.tenant_id is null or r.tenant_id = m.tenant_id)
    join public.branches b on b.tenant_id = mr.tenant_id and b.id = mr.branch_id and b.status = 'active'
   where m.user_id = auth.uid()
     and m.status = 'active'
     and t.status in ('trial', 'active')
     and private.mfa_satisfied();
$$;
revoke all on function private.catalog_visible_branch_ids() from public, anon;
grant execute on function private.catalog_visible_branch_ids() to authenticated, service_role;

-- Called only from the definer RPCs below (not executable by API roles).
-- True when the caller may manage catalogue data of `branch` with `perm`: an organization-scoped grant
-- (any branch of the business, suspended branches included) or a grant for that active branch.
create function private.can_manage_catalog_branch(tenant uuid, branch uuid, perm text) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.branches b where b.id = branch and b.tenant_id = tenant)
     and (tenant in (select private.org_tenant_ids_with_permission(perm))
          or private.has_branch_permission(tenant, branch, perm));
$$;
revoke all on function private.can_manage_catalog_branch(uuid, uuid, text) from public, anon, authenticated;
grant execute on function private.can_manage_catalog_branch(uuid, uuid, text) to service_role;

-- Reference hooks (D11-7, BR-WF-05): how many records refer to a service / resource. Nothing does yet;
-- FEAT-014 (appointments) replaces these with real counts. Referenced rows are archived/retired, never
-- deleted.
create function private.service_reference_count(p_service_id uuid) returns integer
language sql stable set search_path = '' as $$
  select 0;
$$;
create function private.resource_reference_count(p_resource_id uuid) returns integer
language sql stable set search_path = '' as $$
  select 0;
$$;
revoke all on function private.service_reference_count(uuid), private.resource_reference_count(uuid)
  from public, anon, authenticated;

-- Find or create a category / resource type by name (case-insensitive), within a tenant.
create function private.catalog_category_id(p_tenant_id uuid, p_name text) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_id uuid;
begin
  if length(v_name) not between 2 and 40 then
    raise exception 'invalid_category' using errcode = 'P0001';
  end if;
  select id into v_id from public.service_categories
   where tenant_id = p_tenant_id and lower(btrim(name)) = lower(v_name);
  if found then
    return v_id;
  end if;
  if (select count(*) from public.service_categories where tenant_id = p_tenant_id) >= 100 then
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

create function private.catalog_resource_type_id(p_tenant_id uuid, p_name text) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_id uuid;
begin
  if length(v_name) not between 2 and 40 then
    raise exception 'invalid_resource_type' using errcode = 'P0001';
  end if;
  select id into v_id from public.resource_types
   where tenant_id = p_tenant_id and lower(btrim(name)) = lower(v_name);
  if found then
    return v_id;
  end if;
  if (select count(*) from public.resource_types where tenant_id = p_tenant_id) >= 50 then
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
revoke all on function private.catalog_category_id(uuid, text), private.catalog_resource_type_id(uuid, text)
  from public, anon, authenticated;

-- RLS --------------------------------------------------------------------------------------------------
alter table public.service_categories enable row level security;
alter table public.services enable row level security;
alter table public.service_branches enable row level security;
alter table public.resource_types enable row level security;
alter table public.service_resource_requirements enable row level security;
alter table public.resources enable row level security;

-- Business-wide catalogue: any active member of the business (D11-1). No write policies (RPC only).
create policy service_categories_select on public.service_categories for select to authenticated
  using (tenant_id in (select private.active_tenant_ids()));
create policy services_select on public.services for select to authenticated
  using (tenant_id in (select private.active_tenant_ids()));
create policy service_branches_select on public.service_branches for select to authenticated
  using (tenant_id in (select private.active_tenant_ids()));
create policy resource_types_select on public.resource_types for select to authenticated
  using (tenant_id in (select private.active_tenant_ids()));
create policy service_resource_requirements_select on public.service_resource_requirements for select to authenticated
  using (tenant_id in (select private.active_tenant_ids()));
-- Branch-owned: only branches where the reader holds a role (D11-6).
create policy resources_select on public.resources for select to authenticated
  using (tenant_id in (select private.active_tenant_ids())
         and branch_id in (select private.catalog_visible_branch_ids()));

-- Restrictive MFA policies (pattern of migration 20261125071046, B3).
do $$
declare
  t text;
begin
  foreach t in array array['service_categories', 'services', 'service_branches', 'resource_types',
                           'service_resource_requirements', 'resources'] loop
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()))',
      t || '_mfa_satisfied', t);
  end loop;
end;
$$;

-- RPCs -------------------------------------------------------------------------------------------------

-- Which branches the caller may manage services / resources in (answers only about auth.uid()).
create function public.my_catalog_access(p_tenant_id uuid)
returns table (service_branch_ids uuid[], resource_branch_ids uuid[])
language sql stable security definer set search_path = '' as $$
  select
    coalesce((select array_agg(b.id order by b.name) from public.branches b
               where b.tenant_id = p_tenant_id
                 and private.can_manage_catalog_branch(p_tenant_id, b.id, 'service.manage')), '{}'),
    coalesce((select array_agg(b.id order by b.name) from public.branches b
               where b.tenant_id = p_tenant_id
                 and private.can_manage_catalog_branch(p_tenant_id, b.id, 'resource.manage')), '{}');
$$;

create function public.save_service(
  p_tenant_id uuid,
  p_service_id uuid,               -- null = create
  p_name text,
  p_category text,
  p_description text,
  p_duration_minutes integer,
  p_buffer_before_minutes integer,
  p_buffer_after_minutes integer,
  p_price_paisa bigint,
  p_deposit_paisa bigint,          -- null or 0 = no deposit
  p_online_bookable boolean,
  p_status text,
  p_branch_ids uuid[],
  p_resource_types text[],         -- names; created in the business when new
  p_expected_version integer       -- required when updating
) returns public.services
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_desc text := nullif(btrim(coalesce(p_description, '')), '');
  v_deposit bigint := nullif(p_deposit_paisa, 0);
  v_branches uuid[];
  v_old_branches uuid[] := '{}';
  v_type_names text[];
  v_type_ids uuid[] := '{}';
  v_old_types text[] := '{}';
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

  -- Input (the app validates with Zod too; the database is the authority).
  if length(v_name) not between 2 and 80 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if v_desc is not null and length(v_desc) > 500 then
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
  select coalesce(array_agg(distinct b), '{}') into v_branches from unnest(coalesce(p_branch_ids, '{}')) b;
  if cardinality(v_branches) = 0 then
    raise exception 'branches_required' using errcode = 'P0001';
  end if;
  if cardinality(v_branches) > 200 then
    raise exception 'invalid_branch' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(v_branches) b
              where b is null or not exists (select 1 from public.branches x where x.id = b and x.tenant_id = p_tenant_id)) then
    raise exception 'invalid_branch' using errcode = 'P0001';
  end if;
  -- Distinct names ignoring case; the first spelling given wins.
  select coalesce(array_agg(d.x order by d.o), '{}') into v_type_names
    from (select distinct on (lower(a.x)) a.x, a.o
            from (select btrim(regexp_replace(n, '\s+', ' ', 'g')) as x, o
                    from unnest(coalesce(p_resource_types, '{}')) with ordinality as u(n, o)
                   where btrim(coalesce(n, '')) <> '') a
           order by lower(a.x), a.o) d;
  if cardinality(v_type_names) > 5 then
    raise exception 'invalid_resource_type' using errcode = 'P0001';
  end if;

  if p_service_id is not null then
    select * into v_old from public.services where id = p_service_id for update;
    -- Unknown service or another business's service: same answer (no probing).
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
  else
    if (select count(*) from public.services s where s.tenant_id = p_tenant_id and s.status = 'active') >= 500 then
      raise exception 'service_limit_reached' using errcode = 'P0001';
    end if;
  end if;

  -- D11-3: a branch-scoped manager may only touch services whose branches (before and after) are all
  -- within their scope. Organization-wide holders manage every service.
  foreach v_b in array (v_branches || v_old_branches) loop
    if not private.can_manage_catalog_branch(p_tenant_id, v_b, 'service.manage') then
      raise exception 'branch_forbidden' using errcode = 'P0001';
    end if;
  end loop;

  if exists (select 1 from public.services s where s.tenant_id = p_tenant_id
              and lower(btrim(s.name)) = lower(v_name) and s.id is distinct from p_service_id) then
    raise exception 'service_name_taken' using errcode = 'P0001';
  end if;

  v_category := private.catalog_category_id(p_tenant_id, p_category);
  foreach v_t in array v_type_names loop
    v_type_ids := v_type_ids || private.catalog_resource_type_id(p_tenant_id, v_t);
  end loop;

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

  delete from public.service_branches where service_id = v_svc.id and not (branch_id = any (v_branches));
  insert into public.service_branches (tenant_id, service_id, branch_id)
  select p_tenant_id, v_svc.id, b from unnest(v_branches) b
  on conflict do nothing;

  delete from public.service_resource_requirements where service_id = v_svc.id and not (resource_type_id = any (v_type_ids));
  insert into public.service_resource_requirements (tenant_id, service_id, resource_type_id)
  select p_tenant_id, v_svc.id, t from unnest(v_type_ids) t
  on conflict do nothing;

  v_action := case
    when p_service_id is null then 'service.created'
    when v_old.status = 'active' and p_status = 'archived' then 'service.archived'
    when v_old.status = 'archived' and p_status = 'active' then 'service.restored'
    else 'service.updated' end;
  perform private.log_audit_event(
    v_action, p_tenant_id, 'service', v_svc.id::text, 'success',
    jsonb_build_object(
      'name', v_svc.name, 'price_paisa', v_svc.price_paisa, 'deposit_paisa', v_svc.deposit_paisa,
      'duration_minutes', v_svc.duration_minutes, 'status', v_svc.status, 'online_bookable', v_svc.online_bookable,
      'branch_ids', to_jsonb(v_branches), 'resource_types', to_jsonb(v_type_names),
      'previous', case when p_service_id is null then null else jsonb_build_object(
        'name', v_old.name, 'price_paisa', v_old.price_paisa, 'deposit_paisa', v_old.deposit_paisa,
        'duration_minutes', v_old.duration_minutes, 'status', v_old.status, 'online_bookable', v_old.online_bookable,
        'branch_ids', to_jsonb(v_old_branches), 'resource_types', to_jsonb(v_old_types)) end));
  return v_svc;
end;
$$;

-- Prototype `safeDelete`: delete an unreferenced service; archive a referenced one (BR-WF-05).
create function public.remove_service(p_service_id uuid, p_expected_version integer)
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
    end if;
    perform private.log_audit_event('service.archived', v_old.tenant_id, 'service', v_old.id::text, 'success',
      jsonb_build_object('name', v_old.name, 'reason', 'referenced'));
    return 'archived';
  end if;
  delete from public.services where id = v_old.id;
  perform private.log_audit_event('service.deleted', v_old.tenant_id, 'service', v_old.id::text, 'success',
    jsonb_build_object('name', v_old.name, 'price_paisa', v_old.price_paisa));
  return 'deleted';
end;
$$;

create function public.save_resource(
  p_tenant_id uuid,
  p_resource_id uuid,              -- null = create
  p_branch_id uuid,
  p_name text,
  p_resource_type text,            -- name; created in the business when new
  p_capacity integer,
  p_status text,
  p_notes text,
  p_expected_version integer       -- required when updating
) returns public.resources
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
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
  if length(v_name) not between 2 and 60 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;
  if p_capacity is null or p_capacity not between 1 and 50 then
    raise exception 'invalid_capacity' using errcode = 'P0001';
  end if;
  if p_status is null or p_status not in ('active', 'maintenance', 'retired') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if v_notes is not null and length(v_notes) > 500 then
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
  else
    if (select count(*) from public.resources r where r.tenant_id = p_tenant_id and r.status <> 'retired') >= 300 then
      raise exception 'resource_limit_reached' using errcode = 'P0001';
    end if;
  end if;

  if exists (select 1 from public.resources r where r.tenant_id = p_tenant_id and r.branch_id = p_branch_id
              and lower(btrim(r.name)) = lower(v_name) and r.id is distinct from p_resource_id) then
    raise exception 'resource_name_taken' using errcode = 'P0001';
  end if;
  v_type := private.catalog_resource_type_id(p_tenant_id, p_resource_type);
  select name into v_type_name from public.resource_types where id = v_type;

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

  perform private.log_audit_event(
    case when p_resource_id is null then 'resource.created'
         when v_old.status <> 'retired' and p_status = 'retired' then 'resource.retired'
         else 'resource.updated' end,
    p_tenant_id, 'resource', v_res.id::text, 'success',
    jsonb_build_object(
      'name', v_res.name, 'branch_id', v_res.branch_id, 'type', v_type_name, 'capacity', v_res.capacity,
      'status', v_res.status,
      'previous', case when p_resource_id is null then null else jsonb_build_object(
        'name', v_old.name, 'branch_id', v_old.branch_id, 'type', v_old_type_name, 'capacity', v_old.capacity,
        'status', v_old.status) end));
  return v_res;
end;
$$;

-- Prototype `safeDelete`: delete an unreferenced resource; retire a referenced one (BR-WF-05).
create function public.remove_resource(p_resource_id uuid, p_expected_version integer)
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
    end if;
    perform private.log_audit_event('resource.retired', v_old.tenant_id, 'resource', v_old.id::text, 'success',
      jsonb_build_object('name', v_old.name, 'branch_id', v_old.branch_id, 'reason', 'referenced'));
    return 'retired';
  end if;
  delete from public.resources where id = v_old.id;
  perform private.log_audit_event('resource.deleted', v_old.tenant_id, 'resource', v_old.id::text, 'success',
    jsonb_build_object('name', v_old.name, 'branch_id', v_old.branch_id));
  return 'deleted';
end;
$$;

revoke all on function
  public.my_catalog_access(uuid),
  public.save_service(uuid, uuid, text, text, text, integer, integer, integer, bigint, bigint, boolean, text, uuid[], text[], integer),
  public.remove_service(uuid, integer),
  public.save_resource(uuid, uuid, uuid, text, text, integer, text, text, integer),
  public.remove_resource(uuid, integer)
from public, anon;
grant execute on function
  public.my_catalog_access(uuid),
  public.save_service(uuid, uuid, text, text, text, integer, integer, integer, bigint, bigint, boolean, text, uuid[], text[], integer),
  public.remove_service(uuid, integer),
  public.save_resource(uuid, uuid, uuid, text, text, integer, text, text, integer),
  public.remove_resource(uuid, integer)
to authenticated, service_role;

comment on function public.my_catalog_access(uuid) is
  'SECURITY DEFINER (FEAT-011): branches where the caller may manage services / resources; answers only about auth.uid().';
comment on function public.save_service(uuid, uuid, text, text, text, integer, integer, integer, bigint, bigint, boolean, text, uuid[], text[], integer) is
  'SECURITY DEFINER (FEAT-011): the only write path for services, offerings and requirements; service.manage with branch scope (D11-3), validation, versioning, rate limit, audit.';
comment on function public.remove_service(uuid, integer) is
  'SECURITY DEFINER (FEAT-011): deletes an unreferenced service or archives a referenced one (BR-WF-05); audited.';
comment on function public.save_resource(uuid, uuid, uuid, text, text, integer, text, text, integer) is
  'SECURITY DEFINER (FEAT-011): the only write path for resources; resource.manage for the branch, validation, versioning, rate limit, audit.';
comment on function public.remove_resource(uuid, integer) is
  'SECURITY DEFINER (FEAT-011): deletes an unreferenced resource or retires a referenced one (BR-WF-05); audited.';
comment on function private.catalog_visible_branch_ids() is
  'SECURITY DEFINER (FEAT-011): branches where the caller holds an active role; resource visibility. Reads RLS-protected tables, so definer avoids recursion.';
comment on function private.can_manage_catalog_branch(uuid, uuid, text) is
  'FEAT-011 (invoker; called from the definer RPCs): organization-wide or branch grant of a catalogue permission for a branch of the tenant.';
comment on function private.catalog_category_id(uuid, text) is
  'FEAT-011 (invoker): find-or-create a service category; called only from save_service after its permission checks.';
comment on function private.catalog_resource_type_id(uuid, text) is
  'FEAT-011 (invoker): find-or-create a resource type; called only from save_service/save_resource after their permission checks.';
