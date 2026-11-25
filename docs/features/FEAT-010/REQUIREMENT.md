# FEAT-010: Business Settings & Branches: Requirement

**Wave:** 2 (foundation for bookings) · **Design:** [docs/PERMISSIONS.md](../../PERMISSIONS.md), [docs/BUSINESS_RULES.md](../../BUSINESS_RULES.md) · **Prototype:** `settingsPage()`, `branchesPage()`, editor schema `branches`, `settings-form` handler

## Business objective

A business owner configures how the business takes bookings (hours, slot size, notice and lead times, online booking, deposit, reminders, medical capacity) and keeps its list of branches (locations, hours, contact details, active or suspended). Bookings (FEAT-011+) read these values, so they must be valid by construction and every change must be traceable.

## Actors

Business Admin (holds `settings.manage` and `branch.manage` business-wide) · Branch Manager (views their own branch) · everyone else (no access to these screens; members can still read the business's booking settings and branch directory, which booking needs).

## Scope

Business settings screen (SCR-24): business profile (name, contact phone, contact email, address; time zone and currency shown read-only) and booking policies. Branches screen (SCR-16): list, add, edit, suspend and reactivate. Typed reader `getTenantSettings(tenantId)` for later modules. Audit events, seed data, tests.
**Out of scope:** plan quotas on the number of branches (prototype "Your subscription" shows them for illustration only; Wave 4), the prototype's "Filter branch" button (a global branch filter does not exist yet), per-branch time zones (fixed to `Asia/Karachi`), industry extensions screen.

## Decisions taken under D-13 (Product Owner can overrule)

| ID     | Decision                                                                                                                                                                                                                                                                                 |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D10-1  | Settings stay in `tenants.settings` (jsonb, as designed in DATABASE.md) with a CHECK constraint that accepts only known keys with valid values; profile fields are typed columns (`contact_phone`, `contact_email`, `address`). Keys missing from the stored object take their defaults. |
| D10-2  | Valid ranges: opening/closing `HH:MM` with closing after opening; slot 10/15/20/30/45/60 minutes; cancellation notice and lead time 0–168 whole hours; deposit 0–100 % (≥ 1 % when a deposit is required); normal patients per provider/day 1–100; additional patients 0–30 (BR-WF-04).  |
| D10-3  | Settings and branches change only for people holding `settings.manage` / `branch.manage` through an **organization-scoped** role (business-wide authority, like D4-9). Both are high-privilege, so under D-07 they need a two-step-verified session.                                     |
| D10-4  | New permission `branch.view` (branch scope, not high-privilege), granted to Business Admin and Branch Manager. The Branches page lists every branch for business-wide holders and only the covered active branch for branch-scoped holders.                                              |
| D10-5  | Branch writes go only through the audited function `save_branch`; direct `insert`/`update` on `branches` is revoked (it was allowed by FEAT-002 policies). This makes the audit and the last-branch guard impossible to bypass.                                                          |
| D10-6  | A business always keeps at least one active branch; suspending the last one is refused. New branches start active.                                                                                                                                                                       |
| D10-7  | Branch names are unique per business ignoring case and repeated spaces; the business name stays unique across businesses (BR-TN-01) and can be changed by the owner (the workspace address/slug does not change).                                                                        |
| D10-8  | Medical capacity controls and extended shifts apply to healthcare industries only (prototype `isMedical()` list); turning extended shifts on for any other business is refused.                                                                                                          |
| D10-9  | The branch directory and booking settings stay readable by every active member of the business (as approved in FEAT-002 AC-002-03): bookings, the front desk and the future customer portal need them, and they contain no personal data.                                                |
| D10-10 | Optimistic versions (`tenants.settings_version`, `branches.version`); a stale save is refused with a reload message.                                                                                                                                                                     |
| D10-11 | Rate limits: 30 settings saves and 60 branch saves per person per hour in the database (these count **successful** saves only, because a refusal rolls back its own counter), plus 60 attempts per hour counted by the server action before each call (refusals count there).            |
| D10-12 | Captions the prototype marked as simulated are replaced by what the setting does ("Remind customers before their appointments", "Online bookings ask for the default deposit (recorded, not charged)"); the identity card shows the workspace ID, currency and time zone.                |
| D10-13 | (after Stage 8 review, finding 5) Business names containing “ServiceOps” (ignoring case, spaces and punctuation) are reserved, so a business can't pose as the platform. Look-alike Unicode spellings remain a residual risk.                                                            |
