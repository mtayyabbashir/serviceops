# Frontend Audit: ServiceOps Enterprise Prototype v1.2

**Audit date:** 2026-11-25 · **Method:** non-destructive static review of every source file, a formatted read of `assets/app.js`, execution of the bundled tests, and a screenshot baseline captured in headless Chromium. The original upload is unchanged in [`prototype/`](../prototype/).

Notation: **[Observed]** means seen in code or at runtime. **[Inferred]** is a conclusion drawn from what was observed.

## 1. Repository structure and technology

| Item                | Finding                                                                                                                                                           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stack               | Plain HTML5 + CSS3 + vanilla ES2020 JavaScript in a single IIFE. No framework, bundler, package.json, TypeScript or dependencies. [Observed]                      |
| Size                | `app.js` 207 KB (445 minified-style lines ≈ 6,100 formatted), `catalog.js` 102 KB (product requirement catalogue), `styles.css` 33 KB                             |
| Entry               | `index.html` loads `catalog.js` then `app.js`; `serviceops-preview.html` is a self-contained inlined copy; `dist/` is a byte-identical copy (verified with `cmp`) |
| Rendering           | String templates assigned with `innerHTML` (10 call sites); global event delegation (`handleClick/Submit/Change/Input/Key`) using `data-action` attributes        |
| Routing             | In-memory `ui.page`; **no URL routing**: deep links, the back button and refresh-to-page do not work [Observed]                                                   |
| State               | One global `db` object (23 collections) persisted to `localStorage` key `serviceops_enterprise_demo_v5`; a `ui` object for view state                             |
| Version control     | None supplied (no `.git`). Initialized in this repository.                                                                                                        |
| Build/deploy config | None. `run_demo.py` is a Python static server. No Vercel, Docker or CI configuration.                                                                             |
| Tooling scripts     | `start-preview.sh/.bat`, `run_demo.py`                                                                                                                            |

## 2. Navigation and screens

36 page identifiers in `PAGES`, exposed through role-specific menus in `NAV`. Full per-screen detail is in [FEATURE_INVENTORY.md](FEATURE_INVENTORY.md).

| Group                       | Screens                                                                                                                            |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Platform (5)                | Platform overview, Business directory (+3-step onboarding wizard), Subscriptions & plans, Support desk, Platform analytics         |
| Workspace (4)               | Overview, Calendar (day/week), Appointments, Front desk                                                                            |
| Customers (2)               | Customers, Sales pipeline (leads)                                                                                                  |
| Operations (6)              | Services & pricing, Team & users, Rosters & leave, Rooms & resources, Branches, Tasks                                              |
| Finance & growth (6)        | Payments & invoices, Packages, Inventory & purchasing, Messaging & campaigns, Workflow automation, Reports & analytics             |
| Setup (7)                   | Business settings, Industry extensions, Roles & permissions, Integrations & API, Subscription, Activity & audit, Product blueprint |
| Restricted/self-service (6) | Quick booking (mobile agent), Customer overview, Book, My appointments, My packages, Profile                                       |

**Missing screens:** login, logout, forgot/reset password, accept invitation, set password, account states (suspended, pending, expired invitation), unauthorized, session expired, change password, MFA, user invitation management. [Observed: no identity code exists]

## 3. Data model (client-side)

Collections in `db`: `tenants, branches, staff, customRoles, services, resources, customers, appointments, rosterShifts, messageLogs, transactions, packages, entitlements, leads, inventory, tasks, leave, campaigns, workflows, support, integrations, notifications, audit, orders, feedback`.

- Every business record carries `tenantId`; branch-level records carry `branchId`. [Observed]
- IDs are short random strings (`mkId` uses `Math.random`), so collisions are possible. [Observed]
- Money is a JavaScript `Number` in whole rupees (`amount`, `price`). [Observed]
- Dates and times are separate strings (`date: 'YYYY-MM-DD'`, `time: 'HH:MM'`) with no time zone; the tenant setting `timezone: 'Asia/Karachi'` is stored but **not used** in calculations. [Observed]
- `staff` mixes _employee_, _user account_ (email, role) and _schedule_ (shiftStart/End, daysOff) in one record. [Observed]
- Invoices are **derived** (`invoiceTotals`) from appointment amount minus payments plus refunds; there is no invoice entity. [Observed]
- Seed: 3 fictional tenants, 4 branches, ~20 staff, 90 customers, ~207 appointments, synthetic payments. All data is synthetic. [Observed]

## 4. Roles and authorization (client-side only)

- 8 built-in roles plus tenant custom roles. 12 coarse permission flags (`edit_appointment`, `record_payment`, `manage_settings`, and so on). [Observed]
- `can(action)` is a hard-coded role-name map; `scoped(table)` filters by tenant, branch and assignee. [Observed]
- **The role switcher is open to everyone.** Any visitor can become Platform Admin. This is by design for the demo and must not survive into production. [Observed]
- Inconsistent guards (relevant as requirements for the backend):
  - Refunds (`submitRefund`) have **no permission check**. [Observed]
  - The generic editor (`submitEditor`) checks permissions only for tenant records; per-entity create/update permissions rely on hidden buttons. [Observed]
  - `edit_appointment` covers create, update, status changes and cancel; `edit_customer` covers create and update. The prototype's own RBAC document asks for these to be split. [Observed]

## 5. Business logic found in the frontend

The most valuable asset in the prototype is its domain logic. All of it runs only in the browser today and must be re-implemented server-side. It is catalogued in [BUSINESS_RULES.md](BUSINESS_RULES.md):

- Booking availability engine (`validateBooking`, ~200 lines): business hours, lead time, provider shift / date roster / break / leave / day off, service duration + buffer, provider overlap, resource type and overlap, medical daily capacity + extended shifts, branch restriction for booking agents.
- Appointment state machine (`transitionAppointment`).
- Payment and refund rules (`submitPayment`, `submitRefund`, `invoiceTotals`).
- Customer cancel/reschedule windows, online-booking toggle.
- Roster, leave and custom-role validations.
- WhatsApp template rendering and confirmation queue (simulated).

## 6. Quality attributes

| Attribute              | Assessment                                                                                                                                                                                                                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Visual design          | Strong, consistent design system: CSS variables (`--navy #101e30`, `--primary #087f78`, radius 14px, Inter font stack), cards, badges, tables, modals, toasts. **Preserve.** Baseline in `docs/baseline/screenshots/`                                                                                                                                  |
| Responsive             | Desktop sidebar collapses to a mobile menu; quick-booking is mobile-first. Verified at 1440 and 390 px.                                                                                                                                                                                                                                                |
| Accessibility          | Partial: `aria-live` toast region, `aria-hidden` icons, labelled form fields. Gaps: no URL routing, so no per-page `<title>`; focus management in modals is unverified; many actions are icon-only buttons (needs an audit with axe in Phase 3); colour contrast of muted text (`#91a0a9` on white) is likely below WCAG AA for small text. [Inferred] |
| Error handling         | Toast messages for validation; no network/error states exist because there is no network.                                                                                                                                                                                                                                                              |
| Loading / empty states | Empty states exist (`empty()` helper). No loading states (none needed today).                                                                                                                                                                                                                                                                          |
| Security               | Output escaping via `esc()` is applied broadly [Observed]; full XSS review is moot until real data exists. No secrets in code [Observed: grep found none]. No CSP. Everything is client-trusted by design.                                                                                                                                             |
| Tests                  | `node tests/smoke.test.cjs`: **PASS** (76 role/page combinations). `node tests/enhancements.test.cjs`: **PASS** (28 checks). `tests/browser-workflows.py`, `tests/roles-mobile.test.py`: **NOT RUN** (Python Playwright isn't installed in this environment; they also hard-code `/usr/bin/chromium`).                                                 |
| Baseline capture       | `scripts/capture-baseline.mjs`: 27 screenshots (20 desktop, 7 mobile), **0 page errors**.                                                                                                                                                                                                                                                              |
| Technical debt         | See [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md). Main issue: one 6,000-line file mixing view, state, domain logic and permissions.                                                                                                                                                                                                                          |

## 7. Classification summary

Using the six categories from the brief:

| Category                                    | Items                                                                                                                                                                                                                                          |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Fully implemented with a working backend | **None**                                                                                                                                                                                                                                       |
| 2. Partially implemented                    | None in the backend sense; all modules are UI-complete demos                                                                                                                                                                                   |
| 3. Frontend-only                            | All 36 screens and all workflows                                                                                                                                                                                                               |
| 4. Dependent on mock/hardcoded data         | All modules (seeded `localStorage`); "current user" is hard-coded per role (`s1`, `s3`, `s4`, `s7`, `s_mobile1`); customer portal identity defaults to `c1`; plans and prices hard-coded                                                       |
| 5. Missing                                  | Authentication, sessions, invitations, password recovery, MFA, real user accounts, server-side authorization, email, audit integrity, URL routing, persistence, concurrency control, real payment/messaging integrations                       |
| 6. Incorrect or insecure (for production)   | Open role switcher; client-side permission checks; ungated refund; float money; `Math.random` IDs; time-zone-naive scheduling; non-atomic booking checks; customer phone search with no rate limit (enables enumeration once real data exists) |

## 8. Recommendation

The prototype is a high-quality **UX reference and requirements source**, not a codebase to extend in place: it has no module boundaries, no types, synchronous in-memory data access everywhere, and string-built HTML. Connecting it to a real backend would mean rewriting the data access of every screen anyway. The recommended path (see [ADR-0001](decisions/ADR-0001-application-framework.md)) is to **port it screen by screen into Next.js + TypeScript, reusing `styles.css` and the markup structure unchanged**, so the visual identity is preserved and can be regression-checked against the baseline.
