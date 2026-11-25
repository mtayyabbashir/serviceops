# FEAT-008a: Technical Specification

## Database (migration `…_feat008_platform_console.sql`)

- `public.bootstrap_platform_admin(p_user_id uuid)`: SECURITY DEFINER, **service_role only**. Locks `platform_admins` (exclusive), refuses if any non-revoked row exists, inserts the grant, audits `platform.admin.bootstrapped` (actor type `system`).
- `public.platform_tenant_directory()`: SECURITY DEFINER, `authenticated`; returns nothing unless `private.is_platform_admin()` (aal2 + active grant). Columns: tenant fields, branch count, active member count, owner names and emails (members holding the system `business_admin` role; emails from `auth.users`).
- `public.platform_update_tenant(p_tenant_id, p_plan, p_status, p_reason, p_expected_updated_at)`: SECURITY DEFINER, `authenticated`; checks `is_platform_admin()`, rate limit (60/hour per admin), allowed transitions (D8-2), reason for suspend/close (D8-3), optimistic check on `updated_at`; audits `platform.tenant.updated` with actor type `platform_admin`.
- `public.my_platform_access()` returns `boolean`: whether the caller has an active grant (answers only about `auth.uid()`, independent of aal, so the app can route to the set-up page).
- The three `authenticated` RPCs are added to the reviewed-RPC guard list.

## App

- `src/modules/platform/{context.ts, actions.ts, navigation.ts}`: `requirePlatformAdmin(path, {allowSetup})`: claims → second step (`requireMfaPassed`) → `my_platform_access` (not granted → 404) → no verified factor → `/platform/security`.
- Routes: `src/app/platform/{layout.tsx, page.tsx, tenants/page.tsx, security/page.tsx, [section]/page.tsx}`; every page calls `requirePlatformAdmin` (frontend-port rule 7 equivalent).
- `AppShell` gains `basePath` / `profileHref` props (no visual change) so the console reuses the prototype shell; the workspace tile shows "ServiceOps Platform · SaaS admin console".
- Landing: `/app` sends platform admins without workspaces to `/platform`; `/select-organization` shows a "Platform console" card; `safeNextPath` allows `/platform`; `proxy.ts` protects `/platform` like `/app`.
- `scripts/bootstrap-platform-admin.mjs` (`pnpm bootstrap:platform-admin`): supabase-js admin client from env vars only; host confirmation; `createUser` (email confirmed, no password) or lookup; RPC; `resetPasswordForEmail` with `redirectTo = APP_URL/auth/confirm?next=/reset-password`.

## Tests

pgTAP `070_platform_console` (grants, aal, transitions, reason, version, audit, directory content, cross-role denial, bootstrap once). E2E `platform.spec.ts` (set-up gate, enrol, directory, suspend → member blocked → reactivate, non-platform 404, a11y). Script test against the local stack (refuses when an admin exists; succeeds on a fresh grant inside a test).

## After the Stage 8 review (`…_feat008_review_hardening.sql`)

- `private.is_platform_admin()` also requires `private.has_verified_factor()` (D8-7).
- `audit_events_select`: platform admins see rows with no tenant or `platform.*` actions (D8-8).
- `platform_update_tenant`: reason whitespace collapsed (line breaks allowed); no-op saves don't use a rate-limit slot.
- `bootstrap_platform_admin`: refuses banned/deleted users; records when a revoked grant is restored.
- App: `removeFactor` refuses the last factor of a platform admin (`TwoStepCard keepLast`); `updateTenant` counts every attempt (`platform:attempt:<user>`, 60/hour) and records `access.platform_tenant.denied`; version conflicts close the dialog and reload.
- Script: deletes a user it created if the grant fails; `APP_URL` optional (the recovery template uses the project's Site URL); refuses a secret stored in a `NEXT_PUBLIC_` variable.
