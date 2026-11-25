-- FEAT-001: database security baseline (docs/DATABASE.md §1, §5).
--
-- 1. Functions: PostgreSQL grants EXECUTE to PUBLIC on every new function by default, and that is a
--    *global* default, so it must be revoked globally (a per-schema revoke has no effect on it).
--    Supabase also grants EXECUTE per schema to anon and authenticated; both are revoked. After this,
--    every function must grant EXECUTE explicitly to the roles that need it (service_role keeps access).
-- 2. Tables/sequences: Supabase grants anon access per schema; anon (signed-out visitors) gets none.
--    The authenticated role keeps table grants: RLS policies are its boundary (no policy = no rows).
-- 3. The private schema holds internal helpers and is not exposed through the Data API.
--
-- Scope: default privileges apply to objects created by the postgres role (our migrations). Objects
-- created by supabase_admin (e.g. extensions) keep Supabase's own grants.

alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
comment on schema private is 'Internal helpers (authorization functions, rate limits). Not exposed via the Data API.';
