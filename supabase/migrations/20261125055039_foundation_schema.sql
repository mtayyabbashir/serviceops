-- FEAT-002: tenancy & identity foundation schema (docs/DATABASE.md §3).
-- RLS is enabled in this migration (guard tests require it); policies follow in ..._rls_policies.sql.

create extension if not exists citext with schema extensions;

-- Shared trigger: maintain updated_at -------------------------------------------------------------
create function private.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- tenants ----------------------------------------------------------------------------------------
create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  slug extensions.citext not null unique
    check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$'),
  name text not null check (length(btrim(name)) between 2 and 120),
  name_normalized text generated always as (lower(regexp_replace(btrim(name), '\s+', ' ', 'g'))) stored,
  industry text not null check (length(btrim(industry)) between 2 and 80),
  plan text not null default 'starter' check (plan in ('starter', 'growth', 'enterprise')),
  status text not null default 'trial' check (status in ('trial', 'active', 'suspended', 'closed')),
  time_zone text not null default 'Asia/Karachi',
  currency char(3) not null default 'PKR' check (currency ~ '^[A-Z]{3}$'),
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenants_name_normalized_key unique (name_normalized)  -- BR-TN-01
);
comment on table public.tenants is 'Businesses using ServiceOps (SaaS tenants). Writes only via platform RPCs (FEAT-008).';
create trigger tenants_updated_at before update on public.tenants
  for each row execute function private.set_updated_at();
alter table public.tenants enable row level security;

-- branches ---------------------------------------------------------------------------------------
create table public.branches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete restrict,
  name text not null check (length(btrim(name)) between 2 and 120),
  city text not null check (length(btrim(city)) between 2 and 80),
  address text check (address is null or length(address) <= 300),
  phone text check (phone is null or phone ~ '^[0-9+()\- ]{6,20}$'),
  time_zone text not null default 'Asia/Karachi',
  opens_at time not null default '09:00',
  closes_at time not null default '20:00',
  status text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint branches_hours_check check (closes_at > opens_at),  -- BR-WF-06
  constraint branches_tenant_name_key unique (tenant_id, name),
  constraint branches_tenant_id_id_key unique (tenant_id, id)    -- target for composite FKs
);
create trigger branches_updated_at before update on public.branches
  for each row execute function private.set_updated_at();
alter table public.branches enable row level security;

-- profiles (1:1 with auth.users; display data only, never privileges) -----------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  first_name text check (first_name is null or length(btrim(first_name)) between 1 and 80),
  last_name text check (last_name is null or length(btrim(last_name)) between 1 and 80),
  phone text check (phone is null or phone ~ '^[0-9+()\- ]{6,20}$'),
  avatar_path text check (avatar_path is null or length(avatar_path) <= 300),
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();
alter table public.profiles enable row level security;

-- Create a profile for every new identity. Deliberately ignores raw_user_meta_data (user-editable).
create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;
comment on function private.handle_new_user() is
  'SECURITY DEFINER: auth.users insert trigger must write public.profiles regardless of caller. Inserts only the id.';
revoke all on function private.handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- platform_admins --------------------------------------------------------------------------------
create table public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  constraint platform_admins_revoked_after_granted check (revoked_at is null or revoked_at >= granted_at)
);
comment on table public.platform_admins is 'Platform-level grant (not a tenant role). Writes only via bootstrap script / audited platform RPCs.';
alter table public.platform_admins enable row level security;

-- memberships ------------------------------------------------------------------------------------
create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete restrict,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'suspended', 'deactivated')),
  invitation_id uuid,  -- FK added with the invitations table (FEAT-006)
  activated_at timestamptz,
  suspended_at timestamptz,
  deactivated_at timestamptz,
  status_reason text check (status_reason is null or length(status_reason) <= 500),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint memberships_tenant_user_key unique (tenant_id, user_id),
  constraint memberships_tenant_id_id_key unique (tenant_id, id)
);
create index memberships_user_status_idx on public.memberships (user_id, status);
create trigger memberships_updated_at before update on public.memberships
  for each row execute function private.set_updated_at();
alter table public.memberships enable row level security;

-- permissions (server-owned catalogue) -----------------------------------------------------------
create table public.permissions (
  code text primary key check (code ~ '^[a-z_]+(\.[a-z_]+)+$'),
  module text not null,
  description text not null,
  is_high_privilege boolean not null default false,
  scope_kind text not null default 'tenant' check (scope_kind in ('tenant', 'branch'))
);
alter table public.permissions enable row level security;

-- roles (tenant_id null = system template, global and read-only) ---------------------------------
create table public.roles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants (id) on delete restrict,
  key text check (key is null or key ~ '^[a-z_]{3,40}$'),
  name text not null check (length(btrim(name)) between 3 and 60),  -- BR-RL-01
  description text check (description is null or length(description) <= 300),
  scope text not null default 'branch' check (scope in ('organization', 'branch')),
  view_mode text not null default 'full' check (view_mode in ('full', 'mobile')),
  status text not null default 'active' check (status in ('active', 'archived')),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint roles_system_key_required check (tenant_id is not null or key is not null)
);
create unique index roles_tenant_name_key on public.roles (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
create unique index roles_system_key_key on public.roles (key) where tenant_id is null;
create trigger roles_updated_at before update on public.roles
  for each row execute function private.set_updated_at();
alter table public.roles enable row level security;

create table public.role_permissions (
  role_id uuid not null references public.roles (id) on delete cascade,
  permission_code text not null references public.permissions (code) on delete restrict,
  primary key (role_id, permission_code)
);
create index role_permissions_permission_idx on public.role_permissions (permission_code);
alter table public.role_permissions enable row level security;

-- membership_roles -------------------------------------------------------------------------------
create table public.membership_roles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  membership_id uuid not null,
  role_id uuid not null references public.roles (id) on delete restrict,
  branch_id uuid,
  assigned_by uuid references auth.users (id) on delete set null,
  assigned_at timestamptz not null default now(),
  constraint membership_roles_membership_fk foreign key (tenant_id, membership_id)
    references public.memberships (tenant_id, id) on delete cascade,
  constraint membership_roles_branch_fk foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete restrict,
  constraint membership_roles_unique unique nulls not distinct (membership_id, role_id, branch_id)
);
create index membership_roles_membership_idx on public.membership_roles (membership_id);
create index membership_roles_role_idx on public.membership_roles (role_id);
alter table public.membership_roles enable row level security;

-- Consistency: role belongs to the same tenant (or is a system role); branch-scoped roles need a
-- branch; organization roles have none (FR-002-09).
create function private.check_membership_role() returns trigger
language plpgsql set search_path = '' as $$
declare
  r record;
begin
  select tenant_id, scope, status into r from public.roles where id = new.role_id;
  if r.tenant_id is not null and r.tenant_id <> new.tenant_id then
    raise exception 'role belongs to another tenant' using errcode = '23514';
  end if;
  if r.status <> 'active' then
    raise exception 'role is archived' using errcode = '23514';
  end if;
  if r.scope = 'branch' and new.branch_id is null then
    raise exception 'branch-scoped role requires a branch' using errcode = '23514';
  end if;
  if r.scope = 'organization' and new.branch_id is not null then
    raise exception 'organization-scoped role must not have a branch' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger membership_roles_consistency before insert or update on public.membership_roles
  for each row execute function private.check_membership_role();

-- audit_events (append-only) ---------------------------------------------------------------------
create table public.audit_events (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  tenant_id uuid references public.tenants (id) on delete restrict,
  actor_user_id uuid,  -- no FK: audit history must survive user deletion
  actor_type text not null check (actor_type in ('user', 'system', 'platform_admin')),
  action text not null check (action ~ '^[a-z_]+(\.[a-z_]+)+$'),
  resource_type text,
  resource_id text,
  outcome text not null default 'success' check (outcome in ('success', 'denied', 'failure')),
  request_id text check (request_id is null or length(request_id) <= 100),
  ip inet,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object')
);
create index audit_events_tenant_time_idx on public.audit_events (tenant_id, occurred_at desc);
create index audit_events_actor_time_idx on public.audit_events (actor_user_id, occurred_at desc);
alter table public.audit_events enable row level security;

-- Immutability (FR-002-07): no UPDATE ever; DELETE only past the 2-year retention (DATABASE.md §8).
-- Applies to every role, including the table owner.
create function private.protect_audit_events() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'TRUNCATE') then
    raise exception 'audit_events are append-only' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' and old.occurred_at > now() - interval '2 years' then
    raise exception 'audit_events are retained for 2 years' using errcode = '42501';
  end if;
  return old;
end;
$$;
create trigger audit_events_immutable before update or delete on public.audit_events
  for each row execute function private.protect_audit_events();
create trigger audit_events_no_truncate before truncate on public.audit_events
  for each statement execute function private.protect_audit_events();

-- rate limits (internal) -------------------------------------------------------------------------
create table private.rate_limits (
  key text not null check (length(key) <= 200),
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (key, window_start)
);
create index rate_limits_window_idx on private.rate_limits (window_start);
