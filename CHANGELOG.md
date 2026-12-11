# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning: SemVer from the first release.

## [Unreleased]

- 2026-12-11 · Security (SEC-DB-01): review of all 107 database functions signed-in users can call. Fixed: accounts outside a business could use up its daily invitation allowance and add refusals to its activity log; a staff member could link their own login to a customer record through the portal review queue; switching the customer portal on or off now needs a Business Admin (organization-wide settings permission); member status changes are limited to 60 an hour; plan-change requests check ownership before locking the business record; staging test accounts can only join the three synthetic businesses. Hosted retests of password reset (SEC-AUTH-02) and sign-out revocation (SEC-AUTH-03) passed on staging.
- 2026-12-08 · UI: collapsible sections (industry packs, plan editors) look like the rest of the app, and "Edit rule" / "Manage plan" in tables are compact links; checkbox lists are spaced out; support SLA rules are listed urgent to low with readable names and an hours/days hint; two-step verification shows "Authenticator app" instead of a timestamp.
- 2026-12-08 · Activity log: things customers did themselves in the customer portal show the customer ("Sara Khan (online customer)", or "Online customer" for staff without access to customer records) instead of "Former member", on screen and in the CSV export.
- 2026-12-08 · UI: tables wider than their card show a soft edge shadow so it is clear they scroll sideways; the roster page shows date-specific shifts and leave at full width (no cut-off columns or actions); the quick-booking page breadcrumb reads "Quick booking".
- 2026-12-08 · **Staff screens readable for business owners**: dropdowns, tables and buttons show words instead of stored codes ("Appointment status changed", "No show", "Mute CRM"); analytics hides internal IDs after service, branch and provider names unless two share a name, and its chart axis uses whole numbers; platform plan prices are entered in rupees; plain forms across the workspace use the standard field style; empty tables, unavailable areas and pages that need two-step verification explain what to do next.
- 2026-12-08 · **Customer portal redesign**: sign-in, account creation and password reset use the branded two-panel layout (business name and mark instead of a bare form). After "Send verification code" the page clearly switches to "Check your email" with the address, the code and password fields, a resend timer and "use a different email"; the forms also work before the page has fully loaded. The signed-in portal has a top bar with the business, the customer's name and sign-out, customer-friendly empty states, and hides package, payment-request and SMS sections that do not apply.
- 2026-12-08 · Security (SEC-PORTAL-01 resolved): customer portal registration gives the same answer whether or not the typed phone number belongs to an existing customer. A portal registration on a number another customer already uses gets its own record, shown to staff as "(portal, phone not verified)" in customer search; only the customer's own verified email (or the exact phone and name pair) goes to staff review, and a pending review cannot be bypassed. The portal booking catalogue is shown only to registered customers of that business.
- 2026-12-08 · Operations: daily encrypted database backups for the Supabase Free plan (`backup` workflow, inactive until its secrets are set), with a restore script; drill restored all 130 tables with identical row counts. Production plan for a USD 0 budget (`docs/PRODUCTION_PLAN.md`).
- 2026-12-08 · Performance: permission checks in 30 database access policies run once per request instead of once per row. On a synthetic business with 144,000 bookings the dashboard went from about 10.6 s to 5 ms and the week booking list from 1.1 s to 26 ms; the finance dashboard and payments list, which did not finish within 5 minutes, now take about 0.1 s.
- 2026-12-08 · Roles: assigning a role now locks it, so a role cannot change scope or be archived at the same moment it is assigned and end up attached inconsistently (KI-04).
- 2026-12-08 · **Bookings: free times (KI-07)**: the booking form shows each provider's free start times for the chosen service and day (working hours, leave, buffers, existing bookings, rooms/equipment and clinic daily limits applied); picking one fills the provider and time. Saving still re-checks everything.
- 2026-12-08 · **Bookings: paid cancellations (KI-06)**: cancelling or marking no-show on a paid booking now says the payment stays recorded until it is refunded from Payments; once every payment on a cancelled or no-show booking is refunded, its invoice is void instead of being reported as owed.
- 2026-12-08 · Security: signing out, signing out other sessions or a password reset now ends access at the next request instead of when the access token expires (SEC-AUTH-03); the customer portal is closed in the database until a platform operator enables it (SEC-PORTAL-01); staging Auth rate limits tightened (SEC-AUTH-01).
- 2026-12-08 · **Bookings (FEAT-014 review)**: staff can move a booking to another time or provider (it keeps its invoice and history); cancelling needs the cancel permission; check-in only on the day, no-show only after the start, with confirmation, and both can be undone; the front desk and appointment lists show a chosen day or week instead of the latest 250 bookings; staff bookings can no longer be labelled online; providers book only themselves.
- 2026-12-08 · Pilot policy D-16 (b): approving leave, changing weekly hours or date rosters, deactivating a staff profile, removing their branch or suspending a branch is refused when it would leave upcoming bookings outside the person's working time. The message lists the booking times, so they can be cancelled or rebooked first. Bookings racing a roster change are re-checked at commit.
- 2026-12-07 · Fix (FEAT-011 D11-7): deleting a service or resource used by bookings or packages now archives/retires it instead of failing on a foreign key; package plans no longer keep ids of deleted services.
- 2026-12-07 · Pilot finance policies (D-16): cancelled and no-show bookings no longer leave unpaid invoices outstanding; cancelled package bookings no longer reopen an invoice; daily cash reconciliation and the finance summary include cash package sales and their refunds.
- 2026-12-07 · Pilot module scope (D-15): `SERVICEOPS_MODULES` switches optional modules off; off modules disappear from navigation and their pages, server-action posts and API routes return 404. Defaults to the pilot core on Vercel and to all modules locally and in CI. Pilot operating policies recorded as D-16.
- 2026-12-07 · **FEAT-005 User management (pilot scope)**: the Team page shows each member's email and last sign-in; Business Admins and Branch Managers change a member's roles (only roles they could grant themselves, at branches they manage; two-step verification required; audited); Business Admins can now be managed by other Business Admins, and the business always keeps one active Business Admin. Fixed wide tables making mobile pages zoom out.
- 2026-12-07 · Phase 0 stabilization: CodeQL scoped to shipped code (all 8 findings were in the read-only `prototype/`), so the security workflow can pass; `prototype/` excluded from Vercel uploads; Dependabot no longer groups major dev-tool upgrades with routine bumps and holds `@types/node` to the Node 22 runtime; `PLAN.md` status brought up to date.
- 2026-12-02 · Release hardening: bounded webhook request streams, honest worker failure responses, sanitized auth error logging, focused database indexes and equivalent RLS initplans; add local concurrency and query-plan verification. See [release hardening](docs/RELEASE_HARDENING.md).

### Added

- 2026-11-25 · **FEAT-012 Staff, rosters & leave (Wave 2)**:
  - Rosters & leave screen (ported from the prototype): weekly roster grid with an edit-hours dialog, date-specific shifts and days off, leave requests with approve/reject/cancel, staff profiles (branches, colour, skills, bookable, linked team account).
  - Database-enforced rules: branch opening hours, no overlapping shifts or leave, one date roster per person per date, no approving your own leave, branch-scoped managers; audited and rate-limited database functions.
  - Availability building block (working windows in Asia/Karachi) in TypeScript and SQL for booking (FEAT-014).
- 2026-11-25 · **FEAT-006 Invitations & onboarding (Wave 1)**:
  - Team & users page (ported from the prototype): Invite employee dialog limited to roles you may delegate, invitations list with email delivery status, resend and revoke, read-only member list.
  - Invitation links valid 7 days, single use, stored only as a hash and generated in the database (no one, not even the inviter, sees the token); email queued with the invitation in one transaction.
  - `/invite/[token]` accept page (nothing happens until Accept is pressed); new people get an account and set their name and password, existing accounts sign in first; expired, revoked, used and invalid links show neutral messages.
  - Delegation safety in the database (no escalation, Business Admin only by Business Admins, Branch Managers for their branch), rate limits, audit events, daily expiry.
- 2026-11-25 · **FEAT-011 Services & resources (Wave 2)**:
  - Services & pricing and Rooms & resources screens (ported from the prototype) with search, CSV export and editors.
  - Service catalogue with categories, duration, preparation/cleanup buffers, PKR price and optional deposit (integer paisa), online-booking flag, branch offerings and required resource types.
  - Rooms, chairs and equipment per branch with capacity and active/maintenance/retired status; branch managers manage only their branch.
  - Audited database functions; referenced items are archived instead of deleted; synthetic catalogue for the three demo businesses.
  - Review hardening: only business-wide admins add categories/resource types (unused ones are cleaned up), invisible/control characters refused, caps on restore, no new offerings at suspended branches, lakh-style amounts (1,50,000).

- 2026-11-25 · **FEAT-010 Business settings & branches (Wave 2)**:
  - Business settings screen (ported from the prototype): business profile, default hours, slot size, cancellation and lead times, deposit, booking/reminder/notification policies, medical capacity and extended shifts.
  - Branches screen: add, edit, suspend and reactivate branches; Branch Managers see their own branch (new `branch.view` permission).
  - Audited database functions with strict validation (unknown keys refused, BR-WF-06, unique branch names, last active branch kept), business-wide authority, optimistic versions and rate limits.
  - `getTenantSettings(tenantId)` typed reader for booking; seed settings for the three demo businesses and a Branch Manager persona.

- 2026-11-25 · **FEAT-009 Activity & audit log viewer (Wave 1)**:
  - Activity & audit screen (ported from the prototype) for `audit.view` holders: 50-event pages, filters (Asia/Karachi dates, type, outcome, person), search, readable labels and names, details dialog with masked values.
  - Server-side CSV export of the current filter: permission-checked, rate-limited (10/hour), capped at 10,000 rows, formula-injection safe, and recorded as `audit.exported` in the same transaction.
- 2026-11-25 · **FEAT-007 Email platform (Wave 1)**:
  - Transactional outbox in the database: idempotent queueing, leased delivery that never sends twice, retries with backoff (1 m … 6 h), audited final failures, 180-day retention; template variables deleted once sent.
  - EmailService with Resend (HTTP API), Mailpit (local), console and fake providers; escaped system-notice and invitation templates.
  - Worker route for Vercel Cron (secret-protected, daily on Hobby) and a Resend webhook route with Svix signature checks, replay protection, delivery status and a suppression list.
  - Recipient allow-list that fails closed, so staging can't email real people.
  - Review hardening: no resend outside the provider's idempotency window, webhook/worker race closed, tenant-aware idempotency, column-level read access, explicit allow-all switch, erasure function.

- 2026-11-25 · **FEAT-008a Platform admin bootstrap & console (Wave 1)**:
  - `pnpm bootstrap:platform-admin`: one-time, audited creation of the first platform admin (no passwords handled).
  - Platform console (ported from the prototype): overview, Business directory with owners, branches, team, plan and status.
  - Audited plan and status changes (suspend/close need a reason; closed is final in the app); two-step verification mandatory for platform admins.

- 2026-11-25 · **FEAT-004 Roles & permissions (Wave 1)**:
  - Roles & permissions screen (ported from the prototype): role directory, permission matrix, built-in role viewer, "use as template".
  - Create, edit, archive and restore custom roles through audited database functions.
  - Delegation safety: only permissions the editor holds (organization-wide roles need organization-wide grants), reserved built-in names, no high-privilege permissions in mobile roles, optimistic versioning, 50-role cap, rate limit.

- 2026-11-25 · CI: gitleaks allow-list for two exact synthetic test values.

- 2026-11-25 · **FEAT-003 Authentication (Wave 1)**:
  - Login and logout with httpOnly sessions, a nonce CSP and safe redirects.
  - Rate-limited, audited sign-in.
  - Real workspaces from memberships, with choose-business, account-unavailable and no-access states.
  - Password recovery: scanner-safe links, 6-digit codes, a password-changed notice, and all other sessions ended.
  - Profile and change password.
  - TOTP two-step verification with a mandatory gate for high-privilege roles (D-07).

- 2026-11-25 · **FEAT-002 Tenancy & database foundation (Wave 1)**:
  - Tenants, branches, profiles, platform admins, memberships, a 45-code permission catalogue, 6 system roles, role assignments, an append-only audit log and a rate limiter.
  - Branch-aware RLS with live membership checks.
  - Synthetic local seed with a local-only guard.
  - Generated DB types; 100 pgTAP assertions.
  - Independent review findings fixed in a forward-only hardening migration.

- 2026-11-25 · **FEAT-001 Engineering foundation (Wave 0)**:
  - Next.js 16 + TypeScript app with the prototype design system ported verbatim.
  - Permission-driven navigation and preview workspace.
  - Baseline security headers.
  - Local Supabase config (invitation-only, 10-char passwords, 15-min tokens, TOTP).
  - Database security baseline migration with pgTAP guard tests.
  - Vitest, Playwright (E2E, accessibility, visual, prototype parity), Docker-based E2E runner.
  - GitHub Actions CI and security workflows, Dependabot.
  - Vercel region `bom1`.

- 2026-11-25: Repository initialized. Prototype v1.2 preserved in `prototype/`. Phase 0 audit, visual baseline (27 screenshots), Phase 1 engineering foundation proposal (governance, architecture, database, authentication, onboarding, permissions, email, threat model, environments, deployment, testing, ADR-0001…0006, roadmap with costs and decisions).

## 2026-12-02 release verification

- Add approved desktop and mobile dashboard references and improve mobile modal and breadcrumb accessibility.
- Require confirmed MFA assurance before password reset, with an explicit session revocation outcome.
- Verify refund idempotency under concurrency, serialize manual payments with appointment cancellations, and capture authenticated inventory query timings and buffers.
- Add a disposable database restore exercise and the operations runbook. Workflow outcomes are recorded in the [release handover](docs/RELEASE_HANDOVER.md).
