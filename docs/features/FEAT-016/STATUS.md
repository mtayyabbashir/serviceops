# FEAT-016 — Manual front-desk payments

Initial implementation, not yet staged or independently reviewed.

- Invoice auto-created with every appointment and backfilled for existing appointments.
- Cash/card/transfer/wallet **manual recording only**, no charge capture/gateway settlement or refunds.
- Branch-scoped permission required, row locks and idempotency keys prevent duplicate/overpayments.
- Balances, partial and full status and immutable payment events.
- Integration E2E and security review outstanding. Not production ready.

## Finance extension (draft, 2026-11-30)

- Immutable full/partial manual refunds with branch authorization, AAL2, reasons and retry keys.
- Finance-visible unified payment/refund history with date filters and pagination.
- Branch/day cash-count snapshots, opening cash, computed cash movements and variance reason; completed Karachi days only. No cash drops or drawer transfers yet.
- Printable A4 invoice with original service amount, payment history and net balance.
- Database-aggregated branch gross/refunds/net and current outstanding balance.
- No gateway refund, tax accounting, maker-checker approval, or live migration. Generated types are provisional pending CI regeneration. Independent security review, behavioral DB tests and browser regression remain required.

## Payment and cancellation ordering

The forward release migration serializes manual payment eligibility with a concurrent appointment cancellation. Existing permissions and payment idempotency are retained. The disposable database suite tests the wait, denial after cancellation commits, and unchanged ledger. Paid-booking cancellation policy and treatment of package cash in branch reconciliation require Product Owner decisions before pilot acceptance.

## D-16 pilot policies (2026-12-07)

Migration `20261207231000_pilot_finance_policies.sql`, pgTAP `350`: cancelling or marking no-show on an unpaid booking voids its invoice (paid or part-paid invoices are kept; money returns only through an explicit refund); a cancelled package booking returns its session and its invoice stays void (it was reopened before, so the customer appeared to owe the full price); cash reconciliation and the finance summary include cash package sales and refunds of cash package sales. Existing unpaid invoices of cancelled/no-show bookings were voided by the migration.
