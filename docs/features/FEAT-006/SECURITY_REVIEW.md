# FEAT-006: Security Review (Stage 4)

| Threat (THREAT_MODEL)                      | Mitigation                                                                                                                                                                   | Test                          |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Privilege escalation through an invitation | D6-1/D6-2 rule in `invitation_refusal`, applied on create **and** resend; UI offers only `invitable_roles` (same function); tampered requests refused and audited            | pgTAP, E2E AC-006-09          |
| Cross-tenant invitation                    | Tenant from the caller's verified membership (server) and `has_permission` in that tenant (DB); roles/branches of other tenants refused                                      | pgTAP AC-006-10               |
| Token theft / guessing                     | 256-bit random token, SHA-256 at rest, single use under row lock, 7-day expiry, rotated on resend; preview/accept are service_role only                                      | pgTAP (hash, replay, rotate)  |
| Inviter accepting for the invitee          | Token generated in the DB and only written into the outbox payload; no RPC returns it (D6-3)                                                                                 | pgTAP (no token column/value) |
| Token leakage                              | `Referrer-Policy: no-referrer` and noindex on invite/onboarding pages; token never logged (only error codes); payload deleted after send; dead-token emails cancelled        | pgTAP, E2E payload check      |
| Link scanners consuming the invitation     | GET has no side effects; acceptance only on POST (Server Action, origin-checked)                                                                                             | E2E AC-006-02                 |
| Phishing link in the email                 | Origin supplied by trusted server, validated as a bare origin in the DB; renderer refuses non-app origins (D7-13); message escaped as plain text                             | pgTAP invalid_input           |
| Account takeover through acceptance        | Existing accounts with a password or authenticator must sign in as the invited email (+MFA); email match checked in the DB against `auth.users`; mismatched sessions refused | pgTAP, E2E AC-006-06/08       |
| Email enumeration                          | Invalid, unknown, revoked, expired and used links show neutral states without business or email details                                                                      | E2E AC-006-07                 |
| Stale authority                            | Acceptance re-checks role/branch/tenant status and that the inviter is still an active member (D6-9)                                                                         | pgTAP                         |
| Second-factor bypass                       | `user.invite` is high-privilege → aal2 under D-07; acceptance by an MFA-enrolled account requires the MFA step                                                               | pgTAP AC-006-12               |
| Abuse (invite spam, brute force)           | DB limits per inviter/tenant, resend caps, server attempt limiter, accept limits per IP and token                                                                            | pgTAP (resend), unit          |
| Repudiation                                | `invitation.created/resent/revoked/accepted/accept_denied/expired`, `access.invitation.denied`, `auth.invitation.account_created`, `auth.onboarding.password_set`            | pgTAP, E2E                    |

Residual risks: request logs of the hosting platform may record `/invite/<token>` paths (Vercel access logs are not filtered by the app); a person who receives the invitation email effectively proves control of the address (same guarantee as a Supabase invite link, ADR-0004).

Stage 8 results: see [VERIFICATION.md](VERIFICATION.md).
