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
