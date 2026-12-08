-- SEC-AUTH-03 (release handover): an access token stayed usable until it expired after its session was
-- revoked (sign-out, "sign out other sessions", password reset, an administrator removing sessions),
-- because authorization read only the token's claims. Forward-only.
--
-- Every authenticated data path already goes through private.mfa_satisfied() (restrictive RLS policies,
-- private.active_tenant_ids() and therefore every permission helper, and the definer RPCs) or through
-- private.session_aal() (aal2-only operations, platform access). Both now also require the token's
-- session to still exist in auth.sessions and be within its not_after limit, so revocation takes effect
-- at the next request instead of at token expiry.
--
-- Tokens without a session_id claim are not user sessions (service role, the anon key, database tests
-- that set claims directly); they are unaffected. Supabase Auth always issues session_id for user
-- sessions, and a token cannot be forged without the project's signing key. A malformed session_id is
-- not live. Scope: revoked or expired (not_after) sessions; Auth's inactivity timeout and session
-- timebox are enforced by Auth at refresh, not here. The permission catalogue (public.permissions,
-- non-sensitive) is still readable with a revoked token until it expires.

create function private.session_live() returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_sid text := auth.jwt() ->> 'session_id';
begin
  if v_sid is null then
    return true;
  end if;
  if v_sid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return exists (
    select 1 from auth.sessions s
     where s.id = v_sid::uuid
       and s.user_id = auth.uid()
       and (s.not_after is null or s.not_after > now()));
end;
$$;
comment on function private.session_live() is
  'SECURITY DEFINER (reads auth.sessions): true when the caller''s token belongs to a session that still exists. SEC-AUTH-03.';
revoke all on function private.session_live() from public, anon;
grant execute on function private.session_live() to authenticated, service_role;

create or replace function private.session_aal() returns text
language sql stable set search_path = '' as $$
  select case when private.session_live() then coalesce(auth.jwt() ->> 'aal', '') else '' end;
$$;

-- session_aal() is '' for a dead session, so liveness is looked up once on the aal2 path.
create or replace function private.mfa_satisfied() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.session_aal() = 'aal2'
      or (private.session_live() and not private.has_verified_factor());
$$;

-- Platform access read the aal claim directly; route it through the session-aware helper.
create or replace function private.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.session_aal() = 'aal2'
     and private.has_verified_factor()
     and exists (select 1 from public.platform_admins pa where pa.user_id = auth.uid() and pa.revoked_at is null);
$$;
