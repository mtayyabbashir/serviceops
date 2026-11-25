# FEAT-001: Technical Specification

## Solution

- **Framework:** Next.js 16.4 (App Router, Turbopack), React 19, TypeScript strict, pnpm 10. Node ≥ 22.
- **Styles:** `src/styles/prototype.css` = byte-for-byte copy of `prototype/assets/styles.css` (verified by a unit test comparing hashes, so drift is caught). Additions go in `src/styles/app.css`.
- **Icons:** `src/components/ui/icons.ts` holds the prototype's SVG path strings (extracted by script from `app.js`); `<Icon>` renders them. They are static constants, never user data.
- **Components** (`src/components/ui`, `src/components/shell`): same class names and DOM structure as the prototype helpers `layout`, `navHtml`, `pageHead`, `card`, `stat`, `badge`, `table`, `empty`, `field`, `openModal`, `toast`. Improvements: labels bound to inputs (`htmlFor`), modal focus trap and Escape, `aria-current` on active nav.
- **Navigation:** `src/modules/access/navigation.ts`: groups → items `{ id, label, icon, href, anyOf: PermissionCode[] }`; `filterNavigation(groups, permissions)` is pure and unit-tested. `src/modules/access/permissions.ts` defines the permission codes and system role bundles from PERMISSIONS.md.
- **Routes:** `/` → redirect; `/app/[tenant]` overview; `/app/[tenant]/[section]` placeholder; `/dev/ui` (guarded by `process.env.NODE_ENV !== 'production'` → `notFound()`).
- **Headers:** `next.config.ts` `headers()`; HSTS only when `VERCEL_ENV === 'production'`.
- **Env:** `src/lib/env/public.ts` and `src/lib/env/server.ts` (`import 'server-only'`, so client imports fail the build) validate variables with Zod; errors list names, never values; `EMAIL_PROVIDER` is mandatory in production. Wave 0 needs none at runtime.
- **Supabase local:** `supabase` CLI dev dependency; `supabase/config.toml` from `supabase init`, with `project_id = "serviceops"`, `site_url = http://localhost:3000`, email sign-up disabled (invitation-only) and Mailpit on 54324. Migration `security_baseline` revokes the global PUBLIC execute default on functions and Supabase's per-schema anon/authenticated function grants and anon table grants, and creates the unexposed `private` schema. `supabase/tests/000_security_guards.test.sql` (pgTAP, 13 assertions) checks RLS on all public tables, invoker-only views (no materialized views), definer functions with `search_path = ''`, and no anon access, each with a negative control.
- **Testing:** Vitest (jsdom not needed; pure logic), Playwright `tests/e2e` (shell, navigation, mobile, headers, 404 gallery in production), `@axe-core/playwright`, visual snapshots in `tests/e2e/__screenshots__`; `scripts/compare-baseline.mjs` compares the sidebar and top bar of a **fresh render of the current build** with the prototype baseline using `pixelmatch` (both captured in the Playwright image; `scripts/e2e-docker.sh`, `pnpm baseline:capture:docker`).
- **CI:** `.github/workflows/ci.yml` (quality, db, e2e in the Playwright container) and `security.yml` (gitleaks, CodeQL, dependency audit); actions pinned to commit SHAs; `permissions: contents: read` with per-job additions; `persist-credentials: false`; job timeouts.
- **Mobile sidebar:** closed + mobile layout (`matchMedia('(max-width: 950px)')`) → `inert`; focus into the menu on open and back to the menu button on close.
- **Vercel:** `vercel.json` `{ "regions": ["bom1"] }`.

## Security

No secrets or data. Static SVG markup only from constants. Gallery disabled in production. Headers as AC-001-09.

## Rollback

Pure code; revert the branch.
