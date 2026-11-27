# FEAT-013: Plan

| Step | Work                                                                               | Status  |
| ---- | ---------------------------------------------------------------------------------- | ------- |
| 1    | Requirement, decisions D13-1..12, FSD, TSD, security review                        | done    |
| 2    | Migration: table, RLS, helpers, RPCs; seed (90 synthetic customers)                | done    |
| 3    | pgTAP 130 + guard allow-list; mutation checks                                      | done    |
| 4    | Module (phone, CSV, Zod, repository, actions), unit tests                          | done    |
| 5    | Customers page, profile, editor, export, lookup + inline creation (prototype port) | done    |
| 6    | E2E `customers.spec.ts` (desktop + mobile, axe) and full suite                     | done    |
| 7    | Independent review (Stage 8) and fixes                                             | pending |
| 8    | Merge on green, staging migration                                                  | pending |
