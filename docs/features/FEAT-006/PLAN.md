# FEAT-006: Plan

| Step | Work                                                                                              | Status  |
| ---- | ------------------------------------------------------------------------------------------------- | ------- |
| 1    | D-13 decisions; requirement, FSD, TSD, security review (Stages 1–4)                               | done    |
| 2    | Migration: table, RLS, delegation helper, RPCs, outbox integration, acceptance, expiry            | done    |
| 3    | pgTAP 090 + guard allow-list; mutation check                                                      | done    |
| 4    | Server actions, privileged acceptance, onboarding password, unit tests                            | done    |
| 5    | Team page invitation part (port of `staffPage` invite), `/invite/[token]`, `/onboarding/password` | done    |
| 6    | E2E `invitations.spec.ts` (desktop + mobile, Mailpit, axe); whole suite                           | done    |
| 7    | Merge FEAT-007 review fixes; migration reordered after them                                       | done    |
| 8    | Independent review (Stage 8) and fixes                                                            | done    |
| 9    | PR, merge on green (after FEAT-007), staging migration + deploy                                   | pending |
