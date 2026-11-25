# Feature Inventory

Every screen of the prototype, who can reach it, what it does and which data it touches. **Status** applies to all rows: *Frontend-only, mock data (localStorage)*, unless noted. **Release** is the proposed delivery wave (see [../ROADMAP.md](../ROADMAP.md)): **F** = Foundation (auth/users/RBAC/email), **P** = Pilot (MVP business modules), **G** = Growth, **L** = Later / on demand.

Role keys: PA Platform Admin · BA Business Admin · BM Branch Manager · RC Receptionist · SP Service Provider · CA Cashier · MB Mobile Booking Agent · CU Customer · CR Custom role (by permission).

## Platform console

| ID | Screen (`page`) | Roles | Observed actions | Entities | Release |
|---|---|---|---|---|---|
| SCR-01 | Platform overview (`platform`) | PA | KPIs: tenants, MRR, bookings; activity | tenants, appointments, transactions, audit | P |
| SCR-02 | Business directory (`tenants`) | PA | List/search tenants, edit tenant (plan, status trial/active/suspended), **3-step onboarding wizard** (identity → branch/hours/plan → starter service/resource), enter tenant workspace | tenants, branches, services, resources | F (onboarding) / P |
| SCR-03 | Subscriptions & plans (`plans`) | PA | Plan cards (Starter Rs 4,900, Growth Rs 9,900, Enterprise Rs 17,900; hard-coded) | constants | L |
| SCR-04 | Support desk (`support`) | PA | Ticket CRUD (priority, category, status) | support | L |
| SCR-05 | Platform analytics (`platform_analytics`) | PA | Cross-tenant metrics | all | L |

## Business workspace

| ID | Screen | Roles | Observed actions | Entities | Release |
|---|---|---|---|---|---|
| SCR-06 | Overview (`overview`) | BA BM RC SP CA CR | KPIs, 7-day revenue chart, today's appointments, activity | appointments, transactions, customers | P |
| SCR-07 | Calendar (`calendar`) | BA BM RC SP CR | Day/week grid by provider, open booking at slot | appointments, staff, resources | P |
| SCR-08 | Appointments (`appointments`) | BA BM RC SP CR | List/filter by status, **new booking** (customer phone/name search incl. shared phones, inline customer creation, live availability, recurring weekly), edit/reschedule, cancel, detail | appointments, customers, services, staff, resources, rosterShifts, leave | P |
| SCR-09 | Front desk (`frontdesk`) | BA BM RC CA CR | Daily board; transitions confirm → check-in → in service → completed / no-show; **Record payment** (partial/full); checkout | appointments, transactions | P |
| SCR-10 | Customers (`customers`) | BA BM RC SP(own) CA CR | CRUD, search, tags, opt-in, notes, visit history, CSV export | customers, appointments | P |
| SCR-11 | Sales pipeline (`leads`) | BA BM RC CR | Lead CRUD, 5 stages, convert to customer | leads, customers | G |
| SCR-12 | Services & pricing (`services`) | BA BM CR | CRUD: price, duration, buffer, required resource type, online flag | services | P |
| SCR-13 | Team & users (`staff`) | BA BM CR | Employee CRUD with **role, branch, shift, day off, commission**, medical capacity; preview as user | staff, customRoles | **F** (user part) / P (employee part) |
| SCR-14 | Rosters & leave (`roster`) | BA BM SP(own) CR | Date-specific shifts, breaks, medical extended shifts; leave request/approve | rosterShifts, leave, staff | P |
| SCR-15 | Rooms & resources (`resources`) | BA BM CR | CRUD: type, capacity, status incl. maintenance | resources | P |
| SCR-16 | Branches (`branches`) | BA | CRUD, hours, status | branches | P |
| SCR-17 | Tasks & approvals (`tasks`) | BA BM RC SP(own) CA | CRUD, assignment, priority, complete | tasks | G |
| SCR-18 | Payments & invoices (`payments`) | BA BM RC CA CR | Payment log, record payment, refund (partial/full), CSV export | transactions | P |
| SCR-19 | Packages (`packages`) | BA BM RC CA | Package CRUD, assign/sell to customer, consume session | packages, entitlements, transactions | G |
| SCR-20 | Inventory (`inventory`) | BA BM CA CR | Item CRUD, low-stock alerts, purchase order, receive | inventory, orders | G |
| SCR-21 | Messaging & campaigns (`marketing`) | BA BM CR | WhatsApp confirmation toggle + template editor, message log (simulated), campaign CRUD/simulated send | messageLogs, campaigns, customers | G (WhatsApp) |
| SCR-22 | Workflow automation (`workflows`) | BA | Rule CRUD (trigger → action), enable/disable | workflows, tasks, notifications | L |
| SCR-23 | Reports & analytics (`analytics`) | BA BM | Revenue, status mix, no-shows, service performance | appointments, transactions | G |
| SCR-24 | Business settings (`settings`) | BA CR | Hours, slot size, cancel/lead hours, online booking, deposit, reminders, medical capacity/extended shifts | tenants.settings | P |
| SCR-25 | Industry extensions (`verticals`) | BA | 12 vertical packs, preview toggles | catalog | L |
| SCR-26 | Roles & permissions (`permissions`) | BA | Permission matrix; **custom role CRUD** (name, scope branch/org, view mode full/mobile, permissions); archive guard when role is in use | customRoles, staff | **F** |
| SCR-27 | Integrations & API (`integrations`) | BA | Simulated connector states | integrations | L |
| SCR-28 | Subscription (`subscription`) | BA | Plan preview | tenants | L |
| SCR-29 | Activity & audit (`audit`) | BA PA | Activity list (free text) | audit | **F** |
| SCR-30 | Product blueprint (`blueprint`) | BA PA | Explorer: 227 features, 97 processes, 55 rules | catalog.js | Keep as internal doc; not a product screen |

## Restricted and self-service

| ID | Screen | Roles | Observed actions | Entities | Release |
|---|---|---|---|---|---|
| SCR-31 | Quick booking (`quickbook`) | MB, mobile CRs | Big CTA → booking flow, branch-limited; today's branch list | appointments, customers | P |
| SCR-32 | Customer overview (`customer_home`) | CU | Upcoming visits, packages | appointments, entitlements | L (decision D-05) |
| SCR-33 | Book an appointment (`customer_book`) | CU | Service, branch, provider, date/time; honours `allowOnline` | appointments | L |
| SCR-34 | My appointments (`customer_appointments`) | CU | Reschedule/cancel within window | appointments | L |
| SCR-35 | My packages (`customer_packages`) | CU | Remaining sessions | entitlements | L |
| SCR-36 | Profile (`profile`) | SP CU | Shows identity (read-only) | staff/customers | **F** (becomes My Profile) |

## Global UI capabilities

| ID | Capability | Notes |
|---|---|---|
| UI-01 | Role/tenant switcher (avatar menu) | **Replace** with the real signed-in user menu (profile, change password, switch organization when the user has several memberships, logout) |
| UI-02 | Command search (⌘K) | Searches records in memory; becomes a server search with permission filtering |
| UI-03 | Notifications popover | Local notifications; G |
| UI-04 | CSV export | Must become a permissioned, audited server export |
| UI-05 | Guided tour, reset demo data | Demo-only; remove from production build |

## New screens required (do not exist)

| ID | Screen | Feature |
|---|---|---|
| NEW-01 | Login | FEAT-003 |
| NEW-02 | Forgot password / Reset password | FEAT-003 |
| NEW-03 | Accept invitation / Set password / Join organization (existing user) | FEAT-006 |
| NEW-04 | Invitation expired / invalid / revoked | FEAT-006 |
| NEW-05 | Account suspended / deactivated / pending | FEAT-003 |
| NEW-06 | Unauthorized (403), Session expired, Auth error | FEAT-003 |
| NEW-07 | My profile, Change password, MFA enrolment | FEAT-003 |
| NEW-08 | Organization picker (multi-membership users) | FEAT-003 |
| NEW-09 | Users & invitations (list, invite, resend, revoke, change role, suspend/reactivate/deactivate) | FEAT-005/006 |
| NEW-10 | Platform: first business owner invitation (replaces wizard step "owner email") | FEAT-008 |
