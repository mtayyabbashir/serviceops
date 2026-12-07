# FEAT-020 — Packages and memberships

Implemented catalogue creation/edit/archive with version checks, service bundle eligibility, fixed term and prepaid session allowances; snapshot customer purchases; manual sales and fully unused refunds; membership renewal (new non-overlapping term), suspension/resumption/cancellation; appointment reservation, automatic completion and cancellation/no-show handling, invoice duplicate-charge prevention; package collection and session reports. RLS and command permission checks, idempotency keys, audit logging.

Staging migration applied: 20261130211529_packages_memberships. Synthetic authenticated transaction behavior test executed successfully against staging; tests exercised purchase, duplicate retry, reservation, blocked appointment payment, completion, cancellation/release, refusal of used package refunds, unused refund, renewal, report and outsider isolation. Synthetic fixtures were rolled back.

Design decisions: fixed day-based terms and whole sessions, same-branch purchase and redemption, no gateway processing or recurring autopay, no proration/partial package refunds. Existing general finance report does not yet combine package collections; package-specific report is available. No commercial production deploy. Latest frontend CI/format and independent review still required.

## D-16 pilot policies (2026-12-07)

Migration `20261207231000_pilot_finance_policies.sql`, pgTAP `350`: cancelling or marking no-show on an unpaid booking voids its invoice (paid or part-paid invoices are kept; money returns only through an explicit refund); a cancelled package booking returns its session and its invoice stays void (it was reopened before, so the customer appeared to owe the full price); cash reconciliation and the finance summary include cash package sales and refunds of cash package sales. Existing unpaid invoices of cancelled/no-show bookings were voided by the migration.
