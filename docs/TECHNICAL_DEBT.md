# Technical Debt (inherited from prototype v1.2)

These items are resolved by the port (ADR-0001) unless noted. They're listed so the port doesn't carry them over.

| ID | Debt | Where | Resolution |
|---|---|---|---|
| TD-01 | 6,000-line single IIFE mixing view, state, domain and permissions | `prototype/assets/app.js` | Modular port |
| TD-02 | No URL routing (no deep links, back button or titles) | `ui.page` | App Router routes |
| TD-03 | Synchronous global in-memory `db` + localStorage | `readDB/save` | Postgres + server queries |
| TD-04 | Money as JS floats | `amount`, `price` | `bigint` paisa |
| TD-05 | Time-zone-naive date/time strings; tenant timezone unused | appointments | `timestamptz` + branch TZ |
| TD-06 | `Math.random` IDs | `mkId` | `uuid` |
| TD-07 | Role-name-based `can()`; coarse permission flags | `can`, `ROLE_PERMISSIONS` | Permission catalogue |
| TD-08 | Refund action has no permission check | `submitRefund` | `payment.refund` (D-06) |
| TD-09 | Generic editor lacks per-entity permission checks | `submitEditor` | Per-action server checks |
| TD-10 | `staff` conflates employee, user account and schedule | seed/schema | `staff_members` + `memberships` |
| TD-11 | Derived invoices (no invoice entity) | `invoiceTotals` | `invoices` table |
| TD-12 | `dist/` and `serviceops-preview.html` are hand-synced copies | prototype | Not carried over |
| TD-13 | Python browser tests hard-code `/usr/bin/chromium` and need Python Playwright | `prototype/tests/*.py` | Replaced by Playwright (TS) suite |
| TD-14 | Likely low contrast of muted text (`#91a0a9`) | `styles.css` | Contrast fix during the port, verified with axe; visual change kept minimal and documented |
