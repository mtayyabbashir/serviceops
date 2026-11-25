# ServiceOps Enterprise — Interactive Frontend Prototype

**A multi-role, multi-business appointment and service operations SaaS visualization for Lahore, Pakistan.**

![ServiceOps business dashboard](preview-dashboard.png)

## Version 1.1 — implemented feedback (25 November 2026)

This update keeps the existing design and role-aware workspaces while adding the following **interactive browser-level functionality**:

1. **Search customers within New Booking:** type a mobile number or name, see individual matching records (including multiple people sharing one phone), select an existing customer, or use **Add New Customer** to create one in the same dialog. Your selected date, time, staff, service, and resource are preserved while adding a customer.
2. **Live slot availability:** before booking, receive an availability indication based on business hours, staff shifts, breaks, approved leave, date-specific published rosters, existing appointments, and overlapping rooms/equipment/courts. The form rejects conflicts.
3. **Rosters and shifts:** business managers can publish date-specific shifts, set breaks, and manage relevant medical extended shifts. Regular shifts remain available as the default roster.
4. **Front Desk → Record Payment:** record full or partial cash/bank/wallet payments before, during, or after a visit without opening the finance workspace. The corresponding invoice's paid/outstanding status is recalculated from the payment history; overpayments are blocked.
5. **Configurable WhatsApp booking confirmation:** business administrators can enable/disable confirmations, edit the template using placeholders, and inspect the simulated outbound message log. A confirmation log entry is created after successful booking. **No actual WhatsApp messages are transmitted.**
6. **Medical-only capacity:** medical businesses can configure daily normal patient capacity and authorized extra patient allowance (e.g., ten normal + five additional) and date-specific extended-shift windows. Extra daily capacity never silently overrides overlapping provider or room constraints.

**Important:** All features above are browser-local simulations, suitable for UX review, not real-time multi-user, financial, or clinical operations. Data is illustrative and synthetic. `serviceops-preview.html` and `dist/` are regenerated from the updated source. For an explicit English requirements and acceptance-criteria record, read `docs/FEEDBACK-V1.1-REQUIREMENTS.md`.

### Quick demo of the changes

1. Open **Appointments → New booking**. Search the shared phone number already present in the sample customers to see three matching customer profiles; try **Add New Customer** without leaving the booking dialog.
2. Choose a provider, room and date to see **Slot available** or a reason the slot is unavailable. Try booking the same provider or resource twice.
3. Open **Front desk** on the selected date, and use **Record payment** to apply a partial payment; repeat to settle the remaining balance.
4. As **Business Admin**, use **Roster & shifts** for a date-specific schedule, and configure extended healthcare capacity from **Business settings** (medical industry tenants only).
5. Visit **Messages/Communication** to edit the WhatsApp confirmation template and inspect local message records after bookings.

**Automated checks:** `node tests/smoke.test.cjs`; `node tests/enhancements.test.cjs`; `python tests/browser-workflows.py` (requires Playwright and Chromium). The latest v1.2 screenshots are included as `preview-*-v11.png`.

## Start in 30 seconds

**Option A — open directly:** Unzip the project and open `serviceops-preview.html` in a modern browser. It is entirely self-contained, so you do not need Node, npm, React, a backend, or an internet connection. Some browsers restrict persistent storage for `file://` pages.

**Option B — recommended (supports normal browser storage):**

```bash
# Python 3, macOS / Linux / Windows
python3 run_demo.py
```

On Windows use `py run_demo.py` if `python3` is unavailable. Visit **http://localhost:8000**. Stop the server with Ctrl+C. Use a different port with `python3 run_demo.py 8080`.

Alternatively, serve the `dist/` directory with any local static web server, for example `python3 -m http.server 8000 --directory dist`.

No package installation or build step is required. The deployable static output is already in `dist/`.

## What you can try

1. Click your avatar in the top-right corner to change roles and businesses.
2. As **SaaS Platform Admin**, open **Business directory → Onboard new business**. Complete the three-step wizard and enter the newly created business workspace.
3. As **Business Admin**, create customers, services, staff, rooms, equipment, and branches.
4. Create an appointment. The demo checks business hours, staff shifts, breaks, leave, date-specific rosters, service duration, and overlapping staff/resource bookings. The customer input is now a searchable phone/name lookup with inline creation.
5. Go to **Front desk**. Move an appointment through check-in, service start, completion, and simulated checkout. Try the new **Record payment** action before the visit completes and make two partial payments.
6. Try prepaid packages, refunds, inventory orders, lead pipeline, task assignments, marketing messages, analytics, settings, and dashboards.
7. Change to **Service Provider**, **Receptionist**, **Branch Manager**, **Cashier**, or **Customer** to experience different menus and operations.
8. Open **Product blueprint** to explore the original **227 feature requirements**, **97 end-to-end processes**, and **55 business rules**, each searchable by keyword and area.

The project includes three seeded demo organizations: Elmwood Dental Studio, Aura Skin & Wellness, and Momentum Physio & Rehab. These are **fictional demo businesses** and use synthetic customers, staff, payments, and appointments.

## Included workspaces and capabilities

| Workspace / module | Frontend interactions |
|---|---|
| Platform administration | Tenant directory, three-step onboarding, plan/status management, support tickets, platform KPIs |
| Organization administration | Business settings, hours, booking policies, multi-branch setup, subscription previews |
| Access and role experiences | Seven demo roles, contextual navigation, scoped employee workflows, conceptual permission matrix |
| Customer management | Customer records, create/edit, contact preferences, visit history, search, CSV export |
| Sales CRM | Leads, five-stage pipeline, conversion to customer, source tracking |
| Booking | Day/week calendar, inline customer search/create, live conflict feedback, rescheduling, cancellation, recurring weekly booking, availability validation |
| Front desk | Check-in, queue/status progression, direct full/partial payment recording, invoice balance, service completion |
| Workforce | Employees, role/branch assignment, regular and date-specific roster shifts, break windows, medical extended shifts, leave requests and approval |
| Resource management | Rooms, chairs, machines, capacity, availability, maintenance status |
| Finance | Simulated receipt capture at any booking stage, invoice balance/partial settlement, checkout, refunds, payment history, CSV export |
| Packages | Package creation, assignment, recorded package sale, remaining-session consumption |
| Inventory | Stock records, reorder alerts, purchase order creation and goods receipt |
| Tasks | Task CRUD, assignments, priorities and completion |
| Communications | Editable WhatsApp booking confirmation template and delivery log (**simulation only**); campaign previews and opt-in filtering |
| Workflows | Rule CRUD, rule enable/disable, locally triggered tasks/notifications |
| Analytics | Revenue, appointment statuses, no-shows, service performance, SaaS-level metrics |
| Integrations | Sandbox connection state; suggested API surface preview |
| Industry extensions | Twelve vertical feature-pack previews and optional tenant-level toggle |
| Customer portal | Personal dashboard, booking, bookings list, rescheduling, packages, profile |
| Requirements explorer | Original feature, process and business-rule catalogs with detail panels |

## Scope and integrity notice — read before using

This is **not a deployed production SaaS**. It is a **working frontend simulator** designed for user research, demonstrations, UX review, and backend planning. The interaction model is real in the browser, but many external and enterprise capabilities require substantial backend work.

- **Authentication and permissions:** The role switcher only simulates identities. Navigation is role-aware, but all demo records are stored client-side and cannot be considered secure. Real RBAC requires server-side policy enforcement at the tenant, branch, object, and field levels.
- **Storage:** Sample and edited records live in the browser's `localStorage` (when available), not a shared database. Reloads normally preserve data on the same origin, but browsers may block or clear storage. Data will not synchronize across devices/users. Use **Reset demo data** to restore sample records.
- **Payments and subscriptions:** All payments, refunds, MRR, packages, and plan updates are simulations. No payment gateway, banking system, or subscriptions API is called.
- **Notifications and integrations:** WhatsApp, email, SMS, accounting, calendar sync, webhooks, and integrations do not communicate with external systems.
- **Scheduling:** The UI validates resource and staff conflicts for one browser instance. It cannot guarantee atomic reservations across simultaneous users and therefore **must not be used for live bookings**.
- **Advanced blueprint coverage:** All 227 planned features are accessible in the blueprint explorer, but they are **not all implemented**. Deep clinical record modules, payroll, enterprise SSO, real-time multi-user collaboration, complex queues, AI agents, regulatory integrations, and other backend-dependent capabilities are intentionally documented rather than operational. The explorer flags interactive demos versus specifications heuristically; this is not a certified coverage audit.
- **Data protection:** Never enter real patient, identity, payment-card, or confidential customer data in the demo.

## Technical approach

- Plain **HTML5 + CSS3 + modern vanilla JavaScript** — intentionally dependency-free, not a React source project.
- Responsive desktop/tablet/mobile UI with local state and seeded test data.
- A single application entry point (`index.html`), app modules in `assets/app.js`, product requirements in `assets/catalog.js`, design system in `assets/styles.css`.
- All form inputs displayed as untrusted text are escaped before rendering.
- CSV exporting is available for many data tables; actual import/migration requires further development.
- No fonts, scripts, APIs, trackers or external runtime resources are required.

For a real SaaS build, migrate this UI to a component-based frontend (React/Next.js or equivalent), implement backend domain services and an audited database, and replace all simulated integrations before onboarding actual paying businesses. See `docs/ARCHITECTURE-AND-API.md` and `docs/FEATURE-COVERAGE.md`.

## Project files

```
serviceops-enterprise-frontend/
├── index.html                  # Development static entry
├── serviceops-preview.html    # Self-contained offline preview
├── run_demo.py                 # Local server (Python standard library)
├── assets/
│   ├── app.js                  # All demo UI & workflows
│   ├── catalog.js              # 227 features, 97 processes, 55 rules, 12 verticals
│   └── styles.css              # Design system and responsiveness
├── dist/                       # Prebuilt deployable static site
├── docs/
│   ├── DEMO-WALKTHROUGH.md
│   ├── FEATURE-COVERAGE.md
│   ├── ARCHITECTURE-AND-API.md
│   └── SECURITY-LIMITATIONS.md
├── tests/
│   ├── smoke.test.cjs
│   ├── enhancements.test.cjs
│   └── browser-workflows.py
└── preview-*.png              # Screenshots of main workspaces
```

Run `node tests/smoke.test.cjs` to check role-based page rendering using only Node's standard library. Additional browser workflow smoke tests were executed during packaging.

**Product status:** UX and stakeholder demonstration. Not production-ready. Not legal, financial, or clinical systems software.


## Version 1.2: Custom Roles and Mobile Quick Booking
Business Admin → Roles & permissions now supports role creation, editing, access permissions, branch vs. business scope and mobile-first UI. Team & users allows assigning custom roles and previewing a staff user. Mobile Booking Agent demo role provides restricted booking-only workflow. See docs/FEEDBACK-V1.2-ROLES-AND-MOBILE.md.
