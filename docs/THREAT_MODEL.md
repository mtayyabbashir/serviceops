# Threat Model: Foundation (proposed)

Method: STRIDE per trust boundary, mapped to OWASP ASVS 4.0.3 / 5.0 chapters and the OWASP API Security Top 10 (2023). Each module's feature `SECURITY_REVIEW.md` adds feature-specific threats. A control listed here is _designed_, not _verified_, until its test evidence is recorded in [TESTING.md](TESTING.md).

## 1. Assets

| Asset                                                                                       | Sensitivity                                   |
| ------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Customer personal data (names, phones, visit history; clinical context for medical tenants) | High: personal and potentially health-related |
| Staff identities, sessions, MFA factors                                                     | High                                          |
| Financial records (payments, refunds)                                                       | High (integrity)                              |
| Tenant configuration, roles                                                                 | Medium–High (integrity)                       |
| Supabase secret key, Resend API key, webhook secret, DB password                            | Critical                                      |
| Invitation and recovery tokens                                                              | High (short-lived)                            |
| Audit log                                                                                   | High (integrity)                              |

## 2. Trust boundaries

```mermaid
flowchart LR
  B[Browser - untrusted] -- TB1 --> V[Next.js on Vercel - trusted server]
  B -- TB2: direct Data API with user JWT --> DB[(Supabase Postgres + RLS)]
  V -- TB3: user-scoped / secret key --> DB
  V -- TB4 --> RS[Resend]
  RS -- TB5: webhooks --> V
  M[Email inbox & scanners - untrusted] -- TB6: links --> V
  O[Operator machine - bootstrap] -- TB7 --> DB
```

TB2 matters: anyone can call the Supabase Data API directly with their own JWT and the public publishable key, bypassing the Next.js server. **RLS must therefore be complete on its own.**

## 3. Threats and mitigations

| #   | STRIDE | Threat                                                         | Mitigation                                                                                                            | Ref                |
| --- | ------ | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------ |
| T1  | S      | Credential stuffing / brute force on login                     | App rate limits (IP+email, IP) + Supabase limits; generic errors; MFA for privileged users; leaked-password check     | ASVS V2.2, API4    |
| T2  | I      | Account enumeration via login/recovery/invite                  | Identical responses; invitation pages mask email; timing kept similar                                                 | ASVS V2.2.x        |
| T3  | S      | Session theft (XSS, token in storage)                          | httpOnly Secure cookies; strict CSP; React escaping; no `dangerouslySetInnerHTML` with user data                      | ASVS V3, V5        |
| T4  | E      | Forged tenant ID / IDOR across tenants                         | Tenant from verified membership; RLS on every table; composite FKs; pgTAP cross-tenant suite                          | API1, ASVS V4.2    |
| T5  | E      | Privilege escalation via role assignment or custom role        | Delegation check in RPC; system roles immutable; no direct writes to role tables                                      | API5, ASVS V4.1    |
| T6  | E      | Trusting `user_metadata` for privileges                        | Privileges only from DB tables; `user_metadata` treated as display data                                               | Supabase guidance  |
| T7  | T      | Mass assignment (client sets `status`, `tenant_id`, `role_id`) | Zod schemas with explicit allow-lists; RPCs take explicit parameters; column-level grants where needed                | API3               |
| T8  | S/E    | Invitation token replay, guessing, role tampering              | 256-bit token, hashed, single-use, row lock, 7-day expiry, role from DB row only                                      | ASVS V2.5/V3.5     |
| T9  | D      | Email scanners consuming one-time links                        | GET pages have no side effects; POST to act; recovery code fallback                                                   | —                  |
| T10 | I      | Tokens leaking via logs, Referer, analytics                    | Path redaction in logs; `Referrer-Policy: no-referrer` on auth pages; no third-party scripts on auth routes           | ASVS V7.1          |
| T11 | E      | Deactivated user keeps access via unexpired JWT                | Live membership check in RLS on every query; ban + global sign-out; 15-min access tokens                              | BR-ID-06           |
| T12 | T      | Open redirect after login/confirm                              | Relative-path allow-list for `next`; exact redirect URLs in Supabase                                                  | ASVS V5.1.5        |
| T13 | S      | Forged Resend webhooks / replay                                | Svix signature on the raw body; 5-min timestamp window; idempotent on `svix-id`                                       | API10              |
| T14 | D      | Email bombing via invite/resend/recovery                       | Per-user/IP/tenant limits; resend caps; suppression list                                                              | API4               |
| T15 | T      | Email header/content injection                                 | Provider SDK fields; CR/LF rejected; escaped templates; personal message plain text                                   | ASVS V5.2          |
| T16 | I      | Secret key exposure in client bundle or repo                   | `server-only` import guard; no `NEXT_PUBLIC_` for secrets; Gitleaks in CI + pre-commit; separate keys per environment | ASVS V6.4, V14     |
| T17 | E      | `security definer` function abuse                              | `search_path = ''`, minimal grants, revoke from `public`/`anon`, reviewed per function, tests                         | Supabase guidance  |
| T18 | T      | Double booking / overpayment races                             | DB exclusion constraints, row locks in RPCs, concurrency tests                                                        | BR-BK-13, BR-PY-02 |
| T19 | R      | Admin denies an action / log tampering                         | Append-only `audit_events`, no update/delete grants, trigger guard, request IDs                                       | ASVS V7            |
| T20 | E      | Platform admin overreach into tenant data                      | No blanket RLS bypass; platform functions audited; aal2 required                                                      | —                  |
| T21 | I      | Preview deployments hitting production data                    | Separate Supabase projects; Vercel env scoping; prod secrets only in the Production environment                       | ENVIRONMENTS       |
| T22 | T      | Supply chain (malicious dependency / action)                   | Lockfile installs, Dependabot, pinned action SHAs, minimal deps, `pnpm audit` gate                                    | ASVS V14.2         |
| T23 | D      | Resource exhaustion on search/export                           | Pagination caps, statement timeouts, rate limits, row-capped exports                                                  | API4               |
| T24 | I      | Customer phone search used to harvest PII                      | Minimal fields for low-privilege roles, rate limit, audit search volume                                               | BR-CU-04           |

## 4. Security headers (Next.js config)

`Content-Security-Policy` (nonce-based scripts, `default-src 'self'`, `connect-src` to the Supabase URL, `frame-ancestors 'none'`), `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload` (production), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` (`no-referrer` on auth pages), `Permissions-Policy` (camera, microphone, geolocation off), `X-Frame-Options: DENY`.

## 5. Residual risks (accepted until addressed)

Recorded in [RISK_REGISTER.md](RISK_REGISTER.md): no penetration test yet; the Postgres-based rate limiter is coarse; no malware scanning for uploads (no uploads in Foundation); clinical-data obligations for medical tenants not legally assessed.
