# ADR-0003: Authentication and authorization boundary

**Status:** Accepted (PO, 2026-11-25) · **Date:** 2026-11-25

## Context

Supabase exposes the Data API directly to any holder of a user JWT plus the public key, so server-side checks alone are bypassable. Supabase bans do not revoke issued access tokens. JWT custom claims (Custom Access Token Hook) go stale until the token refreshes.

## Decision (proposed)

- Supabase Auth (email/password + TOTP) via `@supabase/ssr` cookies; `getClaims()` in `proxy.ts`, `getUser()` for sensitive operations.
- Authorization data lives in tables (`memberships`, `roles`, `role_permissions`, `membership_roles`, `platform_admins`) and is evaluated **live** in RLS through `security definer` helpers with `search_path = ''`. Permissions are **not** put in JWT claims (avoids staleness); the JWT is used only for `sub`, `email` and `aal`.
- Sensitive writes only via RPC. Access tokens last 15 minutes.

## Consequences

Immediate revocation of tenant access; one membership lookup per statement (mitigated by `(select …)` initplan caching and indexes). Requires comprehensive pgTAP policy tests.
