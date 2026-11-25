# FEAT-001: Status

| Field      | Value                                                         |
| ---------- | ------------------------------------------------------------- |
| Stage      | 10: complete                                                  |
| Readiness  | **Locally verified**. Not staging verified, not deployed      |
| Branch     | `feat/FEAT-001-engineering-foundation` (local; no remote yet) |
| Migrations | `20261125050255_security_baseline.sql`                        |
| Next task  | FEAT-002 Tenancy & database foundation                        |

## Delivered

Next.js 16 app with the prototype design system (verbatim CSS, 56 icons, components), permission-driven navigation, preview workspace and placeholders, security headers, local Supabase config with approved auth settings, database security baseline and guards, unit/E2E/visual/a11y tests, Docker-based renderer-consistent E2E, CI and security workflows, Dependabot.

## Known limitations

See VERIFICATION.md "Not run / limitations". The preview workspace is temporary and is replaced by authenticated tenants in FEAT-002/003. CSP arrives with `proxy.ts` in FEAT-003.

## Outstanding decisions

D-08 sending domain (needed before FEAT-007 staging tests).
