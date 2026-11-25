# FEAT-002: Technical Specification

## Migrations (forward-only, `supabase/migrations/`)

1. `…_foundation_schema.sql`: extensions (`citext`), tables with constraints and indexes, `updated_at` trigger, profile trigger on `auth.users`, membership_roles consistency trigger, audit immutability trigger.
2. `…_authorization_helpers.sql`: `private` helper functions and grants.
3. `…_rls_policies.sql`: RLS enabled + explicit per-command policies; column-level grants on `profiles`.
4. `…_permission_catalogue_and_system_roles.sql`: permission codes + six system roles + grants (PERMISSIONS.md §2).

## Key design points

- **Composite FKs** prevent cross-tenant references: `membership_roles (tenant_id, membership_id) → memberships (tenant_id, id)`, `(tenant_id, branch_id) → branches (tenant_id, id)`.
- **Helper functions** (`private`, `security definer`, `stable`, `set search_path = ''`, execute granted to `authenticated` only):
  - `private.active_tenant_ids()`: setof uuid, tenants where the caller has an active membership and the tenant is trial/active.
  - `private.tenant_ids_with_permission(perm text)`: setof uuid.
  - `private.has_permission(tenant uuid, perm text)` and `private.has_branch_permission(tenant uuid, branch uuid, perm text)` are boolean, for RPCs.
  - `private.is_platform_admin()`: active grant **and** `aal2`.
  - Policies use `tenant_id in (select private.tenant_ids_with_permission('x'))`, so each set is computed once per statement (Supabase RLS performance guidance), not once per row.
  - Why definer: they read RLS-protected membership tables; running them as the caller would recurse.
- **Schema exposure:** `authenticated` gets `usage` on `private` (needed to evaluate policies). The schema is not in the Data API `schemas` list, so it is not exposed.
- **Audit:**
  - `private.log_audit_event(...)` is definer, executable by `service_role` only; RPCs in later features call it internally.
  - The trigger blocks all UPDATEs and blocks DELETE of rows younger than 2 years.
- **Rate limiter:**
  - `private.rate_limit_hit(key, max, window_seconds)` does an atomic upsert on a fixed window.
  - The public wrapper `public.check_rate_limit` is executable by `service_role` only.
- **Profiles:** `update` is granted on columns (`first_name, last_name, phone, avatar_path`) only. The insert comes from a definer trigger on `auth.users`, with no privilege fields.
- **Seed (`supabase/seed.sql`, local only):** two fictional tenants with branches and personas (platform admin, admins, receptionist, suspended member, multi-tenant member), using a documented local-only password.
- **Types:** `pnpm db:types` → `src/lib/supabase/database.types.ts` (committed; CI checks it is current).

## Testing

pgTAP per persona with in-transaction fixtures (independent of the seed): isolation, write denials, suspension, anon, profiles, platform aal, audit immutability, rate limiter, assignment consistency. Unit test: catalogue sync between SQL and TS.

## Rollback

Local/dev only so far. For a remote environment: a forward-fix migration. No remote database exists yet.
