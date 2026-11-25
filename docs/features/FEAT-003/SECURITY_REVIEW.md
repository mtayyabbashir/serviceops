# FEAT-003: Security Review (Stage 4, increment 3a)

| Threat                    | Mitigation                                                                                                                | Test                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| T1 brute force / stuffing | Per-email (hashed) and per-IP limits before calling Auth; Supabase limits; audit                                          | AC-003-03              |
| T2 enumeration            | One generic message for unknown email and wrong password; same code path                                                  | AC-003-02              |
| T3 session theft          | httpOnly cookies via `@supabase/ssr`; nonce CSP; no tokens in client storage                                              | AC-003-11, header test |
| T12 open redirect         | `safeNextPath` allow-list (unit tests for 20+ payloads)                                                                   | AC-003-04              |
| T4 tenant forgery via URL | Tenant read under RLS; slug that isn't visible → 404                                                                      | AC-003-07              |
| T11 suspended user        | RLS live checks; landing sends to account-unavailable                                                                     | AC-003-08              |
| CSRF                      | Server Actions (POST, Next origin check); logout POST only                                                                | review                 |
| New RPC exposure          | `my_workspaces` / `my_permissions` answer only for `auth.uid()`; definer with `search_path = ''`; listed in the RPC guard | pgTAP                  |
| Audit forgery             | `record_audit_event` executable by service_role only                                                                      | pgTAP                  |
| PII in rate-limit / audit | Email stored only as a SHA-256 hash                                                                                       | unit                   |
