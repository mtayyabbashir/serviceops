---
name: supabase-rls
description: Write Supabase migrations, RLS policies, RPC functions and pgTAP tests for ServiceOps safely. Use whenever creating or changing database schema, policies or functions.
---

# Supabase schema, RLS and RPC

Reference: docs/DATABASE.md, docs/PERMISSIONS.md.

1. Create the migration with `npx supabase migration new <name>`. Forward-only; never edit an applied migration.
2. Every new `public` table: `tenant_id` (if tenant-owned), timestamps, constraints, indexes on FK and policy columns, `enable row level security`, and **explicit** select/insert/update/delete policies using `(select private.has_permission(tenant_id, '<code>'))` or `has_branch_permission`. Omit the delete policy when rows are deactivated instead. Never `using (true)`; never grant to `anon` without a written reason.
3. Sensitive multi-row changes → a function in `public` with `security invoker`; if `security definer` is unavoidable: `set search_path = ''`, fully qualified names, `revoke execute from public, anon`, grant only what's needed, and a justification comment.
4. Money `bigint` paisa; time `timestamptz`; `citext` emails; status via `check`.
5. pgTAP tests in `supabase/tests/`: for each table × command, at least one allowed persona and one denied persona, **plus cross-tenant denial**. Use helper functions to impersonate users (set `request.jwt.claims`, `role authenticated`).
6. Run `pnpm db:reset` (local only) then `pnpm test:db`; regenerate types with `pnpm db:types`.
7. Document new tables/functions in docs/DATABASE.md and permissions in docs/PERMISSIONS.md.
   Never run reset/push against a remote project without explicit approval.
