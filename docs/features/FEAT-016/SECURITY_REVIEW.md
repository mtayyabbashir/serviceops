# FEAT-016 — Security review pending

Review idempotency races, manual external-payment misrepresentation, refunded/void states, privileges, RLS joins, amount boundaries and ledger immutability. Verify money in integer paisa, all invoices created transactionally, no direct UPDATE/DELETE allowed, and no PII in audit. Consider immutable trigger enforcing payment records before production. Financial controls and reconciliation are incomplete, so no real gateway transactions are supported.
