# Security Policy

## Reporting a vulnerability

Do not open a public issue. Email the Product Owner (security contact to be published at launch) with the details and steps to reproduce. We aim to acknowledge within 3 business days.

## Baseline

OWASP ASVS (Level 2 target for staff-facing features), OWASP API Security Top 10, STRIDE threat modelling per feature. Details: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md), risks: [docs/RISK_REGISTER.md](docs/RISK_REGISTER.md).

## Rules

- Secrets never enter the repository, logs, client bundles or documentation. Gitleaks runs in CI.
- If a credential is exposed: report its **location only** (never repeat the value), rotate or revoke it immediately in the provider dashboard, then review the access logs.
- Tenant isolation is enforced by PostgreSQL RLS and tested for every table.
- Production access, credentials and data require explicit Product Owner approval.

## Status

No security control is considered verified until test evidence is recorded in docs/TESTING.md or a feature VERIFICATION.md. The application is **not** production-ready.
