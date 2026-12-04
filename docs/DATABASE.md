# Database Architecture (proposed)

Supabase PostgreSQL. The **foundation schema** (identity, tenancy, access, invitations, email, audit) is specified in full here. Business-module tables are outlined and will be specified in their feature TSDs.

## 1. Conventions

| Topic       | Standard                                                                                                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schemas     | `public`: tables exposed through the Data API (RLS mandatory). `private`: helper functions and internal tables, **not exposed**. `auth`/`storage`: Supabase-managed, never altered.       |
| Names       | `snake_case`, plural tables, `id uuid primary key default gen_random_uuid()`, FKs `<entity>_id`                                                                                           |
| Tenancy     | `tenant_id uuid not null references tenants(id)` on all tenant-owned rows; composite FKs to prevent cross-tenant references                                                               |
| Time        | `timestamptz` always (UTC stored); `created_at`/`updated_at default now()`, with `updated_at` maintained by a trigger. Schedules: branch `time_zone text not null default 'Asia/Karachi'` |
| Money       | `bigint` **paisa** (`amount_paisa`), `currency char(3) default 'PKR'`; never `float`/`real`                                                                                               |
| Status      | `text` + `check` constraint (simpler migrations than enums)                                                                                                                               |
| Soft delete | Only where history matters (`status = 'archived'`/`deactivated`); no generic `deleted_at`                                                                                                 |
| Concurrency | `version int` on user-edited aggregates for optimistic locking; exclusion constraints for bookings                                                                                        |
| Email       | `citext` for email columns; normalized lowercase + trimmed                                                                                                                                |
| Migrations  | `supabase/migrations/<timestamp>_<name>.sql`, forward-only, reviewed; no manual schema changes                                                                                            |

## 2. Foundation ERD

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "1:1"
  AUTH_USERS ||--o| PLATFORM_ADMINS : "may be"
  TENANTS ||--o{ BRANCHES : has
  TENANTS ||--o{ MEMBERSHIPS : has
  AUTH_USERS ||--o{ MEMBERSHIPS : "belongs via"
  MEMBERSHIPS ||--o{ MEMBERSHIP_ROLES : assigned
  ROLES ||--o{ MEMBERSHIP_ROLES : ""
  BRANCHES |o--o{ MEMBERSHIP_ROLES : "optional scope"
  ROLES ||--o{ ROLE_PERMISSIONS : grants
  PERMISSIONS ||--o{ ROLE_PERMISSIONS : ""
  TENANTS ||--o{ ROLES : "custom roles (null = system)"
  TENANTS ||--o{ INVITATIONS : issues
  ROLES ||--o{ INVITATIONS : "role offered"
  INVITATIONS |o--o| MEMBERSHIPS : "accepted into"
  TENANTS ||--o{ AUDIT_EVENTS : ""
  EMAIL_MESSAGES ||--o{ EMAIL_EVENTS : ""
```

## 3. Foundation tables

### `tenants`

`id`, `slug citext unique not null` (URL-safe), `name text not null`, `name_normalized` unique (BR-TN-01), `industry text not null`, `plan text check in ('starter','growth','enterprise')`, `status text check in ('trial','active','suspended','closed')`, `time_zone text default 'Asia/Karachi'`, `currency char(3) default 'PKR'`, `settings jsonb not null default '{}'` (validated by check + Zod; moves to typed columns when stable), `created_by uuid`, timestamps. FEAT-010 adds `contact_phone`, `contact_email citext`, `address`, `settings_version` and the CHECK `tenants_settings_valid` (`private.tenant_settings_error`: known keys and ranges only, BR-WF-09).

### `branches`

`id`, `tenant_id`, `name`, `city`, `address`, `phone`, `time_zone`, `opens_at time`, `closes_at time` with `check (closes_at > opens_at)`, `status check in ('active','suspended')`, `unique (tenant_id, name)`, `unique (tenant_id, id)` (target for composite FKs). FEAT-010: `version`, unique index on `(tenant_id, lower(collapsed name))`; writes only through `public.save_branch` (direct insert/update revoked).

### `profiles` (1:1 with `auth.users`)

`id uuid primary key references auth.users on delete cascade`, `first_name`, `last_name`, `phone`, `avatar_path`, `last_seen_at`, timestamps. Created by a trigger on `auth.users` insert. **No role or privilege data here, and nothing trusted from `user_metadata`.**

### `platform_admins`

`user_id uuid primary key references auth.users`, `granted_by`, `granted_at`, `revoked_at`. Writable only by the bootstrap script or another platform admin through an audited function.

### `memberships`

`id`, `tenant_id`, `user_id references auth.users`, `status check in ('active','suspended','deactivated')`, `invitation_id`, `activated_at`, `suspended_at`, `deactivated_at`, `status_reason`, `version`, timestamps, **`unique (tenant_id, user_id)`**.
Invitation lifecycle is kept in `invitations`; identity state stays in `auth.users`. The three are deliberately separate (see [USER_MANAGEMENT.md](USER_MANAGEMENT.md)).

### `permissions` (server-owned catalogue, seeded by migration)

`code text primary key` (e.g. `appointment.create`), `module text`, `description`, `is_high_privilege bool`, `scope_kind check in ('tenant','branch')`.

### `roles`

`id`, `tenant_id uuid null` (**null = system template**), `key text` (system: `business_admin`, `branch_manager`, `receptionist`, `service_provider`, `cashier`, `mobile_booking_agent`), `name`, `description`, `scope check in ('organization','branch')`, `view_mode check in ('full','mobile')`, `status check in ('active','archived')`, `version`; `unique (tenant_id, lower(name))`.

### `role_permissions`

`role_id`, `permission_code`, primary key on both.

### `membership_roles`

`id`, `tenant_id`, `membership_id`, `role_id`, `branch_id null` (required when the role scope is `branch`, enforced by trigger), `assigned_by`, `assigned_at`; `unique (membership_id, role_id, branch_id) nulls not distinct`.

### `invitations`

`id`, `tenant_id`, `email citext not null`, `first_name`, `last_name`, `role_id`, `branch_id null`, `message text check (length ≤ 500)`, `token_hash bytea unique not null` (SHA-256 of a 256-bit random token; the raw token is never stored), `status check in ('pending','accepted','expired','revoked')`, `expires_at timestamptz not null`, `invited_by`, `accepted_by`, `accepted_at`, `revoked_by`, `revoked_at`, `send_count int`, `last_sent_at`, `version`, timestamps.
**Partial unique index:** `unique (tenant_id, email) where status = 'pending'` (BR-ID-03). "Expired" is derived when `expires_at < now()` and written by acceptance attempts and a nightly job.

### `audit_events` (append-only)

`id bigint generated always as identity`, `occurred_at`, `tenant_id null`, `actor_user_id null`, `actor_type check in ('user','system','platform_admin')`, `action text` (e.g. `invitation.created`), `resource_type`, `resource_id`, `outcome check in ('success','denied','failure')`, `request_id`, `ip inet null`, `metadata jsonb` (no secrets, tokens or passwords; PII minimized). Inserts only through `private.log_audit_event()`. `UPDATE`/`DELETE` revoked from every API role; a trigger rejects modification. Indexed on `(tenant_id, occurred_at desc)`.

### `email_messages`, `email_events`, `email_suppressions`

See [EMAIL_ARCHITECTURE.md §6](EMAIL_ARCHITECTURE.md#6-data-model). `email_messages` doubles as the **outbox**.

### `private.rate_limits`

`key text`, `window_start timestamptz`, `count int`, primary key `(key, window_start)`; called through `private.check_rate_limit(key, limit, window)`, which increments atomically and returns allowed/denied.

## 4. Authorization helper functions (`private` schema)

Implemented in `supabase/migrations/*_authorization_helpers.sql`. All are `stable`, `security definer`, `set search_path = ''`, with `execute` granted only to `authenticated` and `service_role`. `authenticated` has `usage` on `private` only so policies can evaluate them; the schema is not exposed through the Data API. Why definer: they read membership/role tables that are themselves protected by RLS, and doing so as the caller would recurse. Each answers questions only about the calling user (`auth.uid()`).

| Function                                                                      | Returns                                                                                                            |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `private.active_tenant_ids()`                                                 | setof tenant ids where the caller has an `active` membership and the tenant is `trial`/`active`                    |
| `private.tenant_ids_with_permission(perm)`                                    | setof tenant ids where the caller holds `perm` through an active role (any branch)                                 |
| `private.is_active_member(tenant)` / `private.has_permission(tenant, perm)`   | boolean forms for RPCs                                                                                             |
| `private.has_branch_permission(tenant, branch, perm)`                         | organization-scoped grant, or a grant scoped to that branch                                                        |
| `private.delegable_permissions(tenant)`                                       | the caller's own permission codes (role assignment is limited to this set)                                         |
| `private.is_platform_admin()`                                                 | active `platform_admins` row **and** `auth.jwt()->>'aal' = 'aal2'`                                                 |
| `private.org_tenant_ids_with_permission(perm)`                                | tenants where `perm` is held through an **organization-scoped** role                                               |
| `private.branch_ids_with_permission(perm)`                                    | active branches where `perm` applies (all branches for organization grants; the assigned branch for branch grants) |
| `private.visible_membership_ids()`                                            | own memberships + memberships within the caller's `user.view` scope                                                |
| `private.visible_profile_ids()`                                               | self + users of visible memberships                                                                                |
| `private.log_audit_event(...)`                                                | audit writer; **service_role only** (users cannot forge entries; trusted RPCs call it internally)                  |
| `private.rate_limit_hit(key, max, window_s)` / `public.check_rate_limit(...)` | atomic fixed-window limiter; the public wrapper is **service_role only**                                           |

Because membership and tenant status are read **live** on every query, suspending a member or a tenant takes effect on the next request even though access tokens stay valid until they expire (Supabase bans do not revoke issued tokens). Verified by pgTAP (AC-002-04/05).

## 5. RLS policy pattern

Every `public` table: `alter table … enable row level security;` plus explicit policies per command. There is no `for all` and no `using (true)`. Example:

```sql
-- The permitted tenant set is computed once per statement (Supabase RLS performance guidance),
-- instead of calling a function per row.
create policy branches_select on public.branches for select to authenticated
  using (tenant_id in (select private.active_tenant_ids()) or (select private.is_platform_admin()));
create policy branches_insert on public.branches for insert to authenticated
  with check (tenant_id in (select private.tenant_ids_with_permission('branch.manage')));
create policy branches_update on public.branches for update to authenticated
  using (tenant_id in (select private.tenant_ids_with_permission('branch.manage')))
  with check (tenant_id in (select private.tenant_ids_with_permission('branch.manage')));
-- no delete policy: branches are suspended, not deleted
```

Sensitive writes (`memberships`, `membership_roles`, `invitations`, `roles`, `audit_events`) have **no direct insert/update policies**. They change only through RPC functions that enforce delegation, last-admin and status rules in one transaction. `anon` has no table grants at all. Policies are tested with pgTAP using several identities per tenant (see [TESTING.md](TESTING.md)).

## 6. Business schema outline (specified per feature later)

| Module     | Tables                                                                                                                                                    | Notable constraints                                                                                                                                                             |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Catalog    | `service_categories`, `services`, `service_branches`, `resource_types`, `service_resource_requirements`, `resources` (**built in FEAT-011**, see its TSD) | price `bigint` paisa; duration/buffer CHECKs; composite tenant FKs; writes only via audited RPCs; resources visible per branch                                                  |
| Workforce  | `staff_members` (optional `membership_id`, because not every provider has a login), `staff_weekly_shifts`, `roster_shifts`, `leave_requests`              | `unique (staff_id, date)` on roster; break within shift                                                                                                                         |
| Customers  | `customers`                                                                                                                                               | `phone_normalized` indexed, **not unique** (BR-CU-01); `pg_trgm` index for name search                                                                                          |
| Scheduling | `appointments` (`starts_at`, `ends_at`, `blocked_until` = end + buffer), `appointment_resources`, `appointment_status_history`                            | `exclude using gist (staff_id with =, tstzrange(starts_at, blocked_until) with &&) where status not in ('cancelled','no_show')`; the same for resources (requires `btree_gist`) |
| Billing    | `invoices`, `payments`, `refunds`                                                                                                                         | `unique (tenant_id, receipt_reference)`; balance checks under `select … for update`                                                                                             |
| Packages   | `packages`, `customer_entitlements`, `entitlement_usages`                                                                                                 | `check (remaining >= 0)`                                                                                                                                                        |

## 7. Seed and environments

`supabase/seed.sql` holds **synthetic data only**, ported from the prototype's three fictional tenants (Elmwood Dental, Aura Skin, Momentum Physio), with local-only test users whose password is documented for local use only. The seed never runs against remote projects. Typed definitions come from `supabase gen types typescript` into `src/lib/supabase/database.types.ts` (check the CLI version for flag names).

## 8. Data retention (proposed defaults; Product Owner to confirm)

| Data                        | Retention                                                |
| --------------------------- | -------------------------------------------------------- |
| Audit events                | 2 years, then archive or delete                          |
| Email messages / events     | 180 days (metadata only; bodies are not stored)          |
| Email suppressions          | While active; lifted ones 180 days after lifting         |
| Expired/revoked invitations | 90 days after final status, then token hash nulled       |
| Rate-limit rows             | 24 hours                                                 |
| Deactivated memberships     | Kept for audit; profile PII erasable on verified request |

Email privacy (FEAT-007 D7-18): `email_messages.recipient_email` is kept with the message for 180 days; template variables (which can hold links) are deleted once a message is sent or finally fails. `email_suppressions` keeps the plain address while the suppression is active, because it records a complaint (an objection to further mail) or an address that bounced; lifted suppressions are purged after 180 days. On a verified erasure request an operator runs `public.email_erase_address(email, keep_suppression)` (service role, audited): it deletes that address's messages and their events, and keeps the suppression unless told otherwise.

### Customer records

FEAT-013 normalizes Pakistan phone numbers to E.164 for matching. Shared phone numbers are supported. The tenant-level duplicate constraint applies to the phone and normalized name together. Archive and restore retain the customer record. Verified erasure anonymizes the live record through the audited RPC. Older copies can persist in WAL and backups until the configured retention window expires.
