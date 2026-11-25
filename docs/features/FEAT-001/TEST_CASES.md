# FEAT-001: Test Cases

| TC        | Covers               | Type         | File / command                                            | Expected                                                                                   |
| --------- | -------------------- | ------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| TC-001-01 | AC-001-01            | E2E          | `tests/e2e/shell.spec.ts` "root redirects"                | `/` → `/app/preview`, heading + preview note                                               |
| TC-001-02 | AC-001-02            | Unit         | `tests/unit/navigation.test.ts`                           | BA menu groups/items/order equal to the prototype (blueprint excluded)                     |
| TC-001-03 | AC-001-03, FR-001-03 | Unit         | navigation.test.ts                                        | Payments hidden without `payment.record`/`finance.view`; shown with either                 |
| TC-001-04 | FR-001-03            | Unit         | navigation.test.ts                                        | Empty groups removed; booking-only set sees only Overview                                  |
| TC-001-05 | AC-001-04            | E2E          | "navigation opens a placeholder"                          | URL, h1, breadcrumb, `aria-current`, `<title>`                                             |
| TC-001-06 | AC-001-05            | E2E (mobile) | "mobile menu opens and closes"                            | Overlay click and Escape close the sidebar                                                 |
| TC-001-07 | D-UI-01              | E2E (mobile) | "keeps the user menu on screen"                           | User block inside the viewport                                                             |
| TC-001-08 | AC-001-07            | E2E + axe    | "no serious or critical accessibility violations"         | none (colour-contrast excluded: TD-14)                                                     |
| TC-001-09 | AC-001-08, FR-001-07 | E2E          | "return 404"                                              | unknown tenant/section and `/dev/ui` in production → 404                                   |
| TC-001-10 | AC-001-09            | E2E          | "security headers"                                        | nosniff, DENY, referrer, permissions; no `x-powered-by`                                    |
| TC-001-11 | AC-001-06            | E2E visual   | "visual snapshot"                                         | matches committed snapshot (≤ 1 % pixels)                                                  |
| TC-001-12 | AC-001-06            | Script       | `pnpm baseline:compare`                                   | sidebar and top bar ≤ 2 % different from prototype baseline                                |
| TC-001-13 | TSD styles           | Unit         | `tests/unit/design-system.test.ts`                        | prototype.css hash identical; 56 icons identical                                           |
| TC-001-14 | BR-PY-07             | Unit         | `tests/unit/format.test.ts`                               | exact paisa formatting incl. > 2^53                                                        |
| TC-001-15 | TSD env              | Unit         | `tests/unit/env.test.ts`                                  | valid config parses; errors name variables, never values                                   |
| TC-001-16 | AC-001-10            | pgTAP        | `supabase/tests/000_security_guards.test.sql`             | RLS on all public tables; invoker views; definer functions pin search_path; no anon writes |
| TC-001-17 | AC-001-10 (negative) | Manual pgTAP | probe table/view/function created, test run, then dropped | each guard fails on its violation                                                          |
