# FEAT-004: Plan

| Step | Work                                                                                     | Status      |
| ---- | ---------------------------------------------------------------------------------------- | ----------- |
| 1    | D-13 recorded; requirement, FSD, TSD, security review (Stages 1–4)                       | done        |
| 2    | Migration `…_feat004_custom_roles.sql`: RPCs, name index, delegation helpers             | done        |
| 3    | pgTAP 050 + guard allow-list; mutation check (delegation disabled → 3 failures)          | done        |
| 4    | Server actions (Zod, `getUser`), error mapping, unit tests                               | done        |
| 5    | Roles & permissions page (port of `permissionsPage`/`openRoleEditor`), permission matrix | done        |
| 6    | E2E `roles.spec.ts` (desktop + mobile, axe)                                              | done        |
| 7    | Independent review (Stage 8) and fixes                                                   | in progress |
| 8    | Docs, PR, merge on green, staging migration + deploy                                     | pending     |
