# Security, privacy and reliability limitations

## Frontend-only prototype — no security boundary

The role switcher is deliberately accessible to everyone for UX demonstration. It is **not authentication**. The application stores all mock tenants and records within one browser storage object and uses JavaScript predicates to hide or scope some UI. These predicates are **not an authorization boundary** and can be bypassed by browser developer tools.

Do not host this code as a public live business system, attach actual sensitive datasets, or connect real payment credentials without redesigning its architecture.

## Required production protections

- Verified identities, password/passkey recovery, MFA for privileged users, and session expiration.
- Backend tenant/branch/role/object-level authorization for every API, export, channel and background job.
- Multi-tenant PostgreSQL access control, indexes, migrations, and backup/restore validation.
- Server-side booking conflict locks and resource allocations; idempotent create/reschedule/cancel.
- Payment tokenization, ledger consistency, refunds, chargebacks, reconciled payment provider webhooks.
- Secure secret storage, webhook signing, rate limiting and replay protection.
- Encrypted transport, protected data at rest, least privilege, vulnerability management and penetration testing.
- Immutable or tamper-evident financial/security audit events and governed retention.
- Local legal review for customer communications, taxes, healthcare/clinical data and privacy obligations.
- Disaster recovery, observability, error budgets and measurable SLAs.

## Why the demo can still be useful

Even with these limitations, the frontend is appropriate for previewing navigation, information architecture, form fields, workflows, status models and mobile responsiveness. It is useful for business-owner interviews, pilot design discussions and technical estimation, provided participants understand the distinction between a demo interaction and a secure backend service.
