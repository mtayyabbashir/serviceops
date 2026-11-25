# FEAT-010: Plan

| Step | Work                                                                                                                    | Status  |
| ---- | ----------------------------------------------------------------------------------------------------------------------- | ------- |
| 1    | Decisions D10-1…12 recorded; requirement, FSD, TSD, security review (Stages 1–4)                                        | done    |
| 2    | Migration `…_feat010_settings_branches.sql`: `branch.view`, settings validation + CHECK, profile columns, RPCs          | done    |
| 3    | pgTAP 080 (59) + updates to 000/010/020/060 for the new rules; mutation checks (3 mutations, all caught)                | done    |
| 4    | `src/modules/settings` (schema, errors, repository with `getTenantSettings`, actions); unit tests incl. SQL ↔ Zod sync | done    |
| 5    | Settings and Branches pages (ports of `settingsPage` / `branchesPage` + branch editor); seed settings and BM persona    | done    |
| 6    | E2E `settings-branches.spec.ts` (desktop + mobile, axe); full suite                                                     | done    |
| 7    | Merge `origin/main` (FEAT-008a), rerun checks; push branch                                                              | done    |
| 8    | Independent review (Stage 8) and fixes; PR, merge on green, staging migration                                           | pending |
