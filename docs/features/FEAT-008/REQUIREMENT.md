# FEAT-008a: Platform admin bootstrap & platform console: Requirement

**Wave:** 1 · **Design:** [AUTHENTICATION.md §7](../../AUTHENTICATION.md), [USER_ONBOARDING.md §7](../../USER_ONBOARDING.md) · **Prototype:** `platformPage()`, `tenantsPage()`, platform navigation · **Split:** D-14 (the onboarding wizard is FEAT-008b, after invitations)

## Business objective

The ServiceOps operator can safely create the very first platform administrator in a new environment, then oversee every customer business from a protected console: see who is on the platform, and change a business's plan or status (for example suspend a non-paying account), with every change audited.

## Actors

Operator (runs the one-time bootstrap from a trusted machine) · Platform admin · everyone else (no access).

## Scope

- `pnpm bootstrap:platform-admin` (one-time, refuses if a platform admin exists, sends a password-setup link, no password handled).
- Platform console `/platform`: overview (stats, recent businesses, recent platform activity), Business directory (search, owner, branches, team, plan, status, joined), change plan/status with a reason.
- Two-step verification mandatory for platform admins, with a set-up page inside the console.
- Sign-in routing: platform admins land in the console; people who are both see it on the choose-business page.

**Out of scope:** onboarding wizard (FEAT-008b), entering a tenant's workspace / support access (Wave 4, audited break-glass), subscriptions/billing, support desk, platform analytics (placeholders kept from the prototype navigation).

## Decisions under D-13 (Product Owner can overrule)

| ID   | Decision                                                                                                                                                                                                                                                              |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D8-1 | Platform admins must use two-step verification from day one (already in AUTHENTICATION §6). Without it, the console shows only the set-up page.                                                                                                                       |
| D8-2 | Status changes allowed: trial → active/suspended/closed; active → suspended/closed; suspended → active/closed. **Closed is final in the app** (reopening needs an operator, because closure starts the retention clock).                                              |
| D8-3 | Suspending or closing requires a written reason (5–500 characters), stored in the audit log.                                                                                                                                                                          |
| D8-4 | The console shows business owners' names and sign-in emails (needed for support), but no customer or booking data.                                                                                                                                                    |
| D8-5 | A platform admin does not enter tenant workspaces from the console (no "Open workspace" button, unlike the prototype) until audited support access exists.                                                                                                            |
| D8-6 | The bootstrap refuses to run if any active platform admin exists; further platform admins are added later through the console (future feature), not the script.                                                                                                       |
| D8-7 | (after Stage 8 review M1) A platform admin can't remove their last authenticator in the app, and platform access in the database also requires a verified authenticator. Re-enrolment after a lost phone will be an audited reset by another platform admin (future). |
| D8-8 | (after review M2) Platform admins see platform-level audit events (sign-ins and platform actions) and platform actions about a business, never a business's internal audit trail. The console's activity feed shows platform actions only.                            |
