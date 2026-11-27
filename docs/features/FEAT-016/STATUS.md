# FEAT-016 — Manual front-desk payments

Initial implementation, not yet staged or independently reviewed.

- Invoice auto-created with every appointment and backfilled for existing appointments.
- Cash/card/transfer/wallet **manual recording only**, no charge capture/gateway settlement or refunds.
- Branch-scoped permission required, row locks and idempotency keys prevent duplicate/overpayments.
- Balances, partial and full status and immutable payment events.
- Integration E2E and security review outstanding. Not production ready.
