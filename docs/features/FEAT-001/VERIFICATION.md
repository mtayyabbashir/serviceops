# FEAT-001: Verification

**Date:** 2026-11-25 · **Environment:** cloud dev container (Linux x64, Node 22.23, pnpm 10.28, Docker 29.9) · **Readiness:** **locally verified** (not staging verified, not deployed: no GitHub repository or Vercel project connected yet).

## Final run (clean `.next`, `test-results`; database reset from scratch)

| Command                                                                                                            | Result                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `pnpm install --frozen-lockfile`                                                                                   | exit 0                                                                                                             |
| `pnpm format:check`                                                                                                | exit 0 ("All matched files use Prettier code style!") after formatting two edited docs                             |
| `pnpm lint`                                                                                                        | exit 0 (no warnings)                                                                                               |
| `pnpm typecheck`                                                                                                   | exit 0                                                                                                             |
| `pnpm test`                                                                                                        | **24/24 passed** (5 files)                                                                                         |
| `pnpm audit --prod --audit-level=high`                                                                             | "No known vulnerabilities found"                                                                                   |
| `pnpm build`                                                                                                       | exit 0 (Next.js 16.4.6)                                                                                            |
| `node scripts/db-reset-local.mjs` (local)                                                                          | exit 0, migrations applied from scratch                                                                            |
| `pnpm test:db`                                                                                                     | **13/13 passed** (5 negative controls, 4 default-privilege checks, 4 schema guards)                                |
| `pnpm test:e2e:docker` (portable mode: install + build + test inside `mcr.microsoft.com/playwright:v1.63.0-noble`) | **17 passed, 5 skipped** (skips are viewport-specific tests: 4 mobile-only on desktop, 1 desktop-only on mobile)   |
| `pnpm baseline:compare` (fresh render vs prototype baseline, same renderer)                                        | sidebar **0.084 %** different (the prototype's live "1" counter badge on Front desk, D-UI-04), top bar **0.000 %** |
| Gitleaks v8.28.0 (Docker) `git` scan                                                                               | no leaks found                                                                                                     |
| Gitleaks `dir` scan                                                                                                | no leaks after allow-listing git-ignored build output (5 hits were Next.js per-build keys in `.next/`)             |

Additional evidence:

- **Mutation checks:**
  - Renaming a menu label made the prototype-derived navigation test fail; restoring it made it pass.
  - Creating a probe table, view and function made each database guard fail; dropping them made them pass.
- **Manual visual review:** I inspected desktop and 390 px screenshots of the overview and a placeholder page.

## Not run / limitations

- The GitHub Actions workflows have **not run on GitHub**. Every step was executed locally with the same commands, and action SHAs were resolved with `git ls-remote`. Running them needs a connected repository.
- Workflow-specific behaviour has not been observed:
  - `pull-requests: read` for gitleaks on private repositories;
  - CodeQL availability, which requires GitHub Code Security on private repositories;
  - `supabase start -x …` on GitHub's runners. The same command succeeded locally.
- Colour contrast (TD-14) is excluded from the axe check and tracked as known debt.
- Modal typing/focus behaviour after the ref fix is covered by code review only (the gallery is not served in production builds, where E2E runs).

## Stage 8: independent review

Reviewer: a separate reviewer agent, given the code and the FEAT-001 specifications but not the implementer's conclusions. Findings and disposition:

| #   | Severity | Finding                                                                                            | Disposition                                                                                                                                                                                               |
| --- | -------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Blocker  | `next-env.d.ts` fails `format:check`, so CI would be red                                           | Fixed: git- and prettier-ignored (Next regenerates it)                                                                                                                                                    |
| 2   | Blocker  | Per-schema revoke can't remove the global PUBLIC EXECUTE default; anon could execute new functions | **Confirmed by reproduction**, fixed with a global revoke. The new test then also caught Supabase's per-schema `authenticated` execute grant, which was revoked too. pgTAP default-privilege checks added |
| 3   | Major    | Guards pass trivially, with no negative control; SELECT unchecked                                  | Fixed: savepoint negative controls for every guard; anon SELECT/INSERT/UPDATE/DELETE + EXECUTE checked                                                                                                    |
| 4   | Major    | search_path check accepted `search_path=public`                                                    | Fixed: requires `search_path=""` (verified format)                                                                                                                                                        |
| 5   | Major    | View check rejected `security_invoker = on`; ignored materialized views                            | Fixed: accepts true/on/1/yes (tested); materialized views in public are forbidden                                                                                                                         |
| 6   | Major    | Modal focus effect re-ran on parent re-render (inline `onClose`)                                   | Fixed: `onClose` in a ref, effect depends on `open`; `useId` title                                                                                                                                        |
| 7   | Major    | Closed mobile sidebar stayed in the tab order and accessibility tree                               | Fixed with `inert` (mobile layout + closed), focus in/out; E2E proves Tab never enters it                                                                                                                 |
| 8   | Major    | Prototype comparison read the committed snapshot, not this build                                   | Fixed: E2E writes a fresh render; the script requires it                                                                                                                                                  |
| 9   | Major    | AC-001-02 not met as written (blueprint omitted; test hard-coded)                                  | AC amended with the documented deviation; test now reads `NAV.business_admin` from the prototype source and checks icons too                                                                              |
| 10  | Minor    | `ENABLE_DEV_GALLERY` escape hatch                                                                  | Removed                                                                                                                                                                                                   |
| 11  | Minor    | CI hardening (credentials, permissions, timeouts, audit placement)                                 | Fixed: `persist-credentials: false`, per-job permissions, timeouts, audit moved to `security.yml`                                                                                                         |
| 12  | Minor    | Reset script used `npx` (possible unpinned download)                                               | Fixed: `node_modules/.bin/supabase`                                                                                                                                                                       |
| 13  | Minor    | Docker runner mixed host `node_modules`; root-owned outputs                                        | Fixed: Linux-only named volume, install + build inside the container by default, outputs chowned to the caller; host reuse is opt-in                                                                      |
| 14  | Minor    | HSTS/COOP untested                                                                                 | Fixed: unit test for production and non-production headers                                                                                                                                                |
| 15  | Minor    | Tapping the current page didn't close the mobile menu                                              | Fixed + E2E                                                                                                                                                                                               |
| 16  | Minor    | Env module not server-only; silent email default in production                                     | Fixed: public/server split with `server-only`; `EMAIL_PROVIDER` required in production; Resend key required with provider `resend`                                                                        |
| 17  | Minor    | Email `max_frequency = 1s`                                                                         | Fixed: 60 s. The `enable_signup = false` interaction with invitations is already flagged for verification in USER_ONBOARDING §3                                                                           |
| N   | Nits     | Tautological test; `^` ranges; Toast timers; dead Notifications button; heading order              | Fixed (removed test, exact versions, timer cleanup, `aria-disabled` + label). Heading order kept as in the prototype (axe: moderate, not a failure)                                                       |
| —   | Note     | "Another agent writing in the folder"                                                              | That was the implementing session itself, writing PLAN/TEST_CASES. No parallel agents edited code                                                                                                         |
