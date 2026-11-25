# FEAT-011: Security Review

## Stage 4 (design) — STRIDE / OWASP API Top 10

| Threat                                               | Mitigation                                                                                                                                                     | Test                        |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Cross-tenant read (API1 BOLA)                        | RLS: `tenant_id in active_tenant_ids()`; resources also branch-scoped; restrictive MFA policy                                                                  | pgTAP 080 (AC-011-05)       |
| Cross-tenant write / id probing                      | Writes only through definer RPCs; tenant from the stored row or verified membership; foreign and unknown ids give the same `not_found`/`invalid_branch` answer | pgTAP 080                   |
| Privilege escalation inside a business (API5)        | `service.manage` / `resource.manage` checked in every RPC; D11-3 branch scope for branch-scoped managers; receptionists read-only                              | pgTAP 080 (AC-011-04/07)    |
| Direct table writes bypassing rules                  | INSERT/UPDATE/DELETE revoked from `authenticated`; no write policies                                                                                           | pgTAP 080 (42501 checks)    |
| Tampering with money (floats, negative, huge)        | `bigint` paisa with CHECKs; string-based rupee parsing; Zod + DB validation                                                                                    | unit `catalog.test.ts`, 080 |
| Losing booking history (repudiation)                 | Referenced rows archived/retired, never deleted (BR-WF-05); every change audited with before/after                                                             | pgTAP 080 (AC-011-08/09)    |
| Lost updates                                         | Optimistic `version` on services and resources                                                                                                                 | pgTAP 080                   |
| Resource exhaustion (API4)                           | 300 writes/user/hour; per-business caps; array sizes capped (branches ≤ 200, types ≤ 5)                                                                        | code review                 |
| CSV/formula injection via names in exports           | `csvCell` prefixes `= + - @` cells                                                                                                                             | unit                        |
| XSS via names/notes                                  | React escaping; no `dangerouslySetInnerHTML` with data                                                                                                         | code review                 |
| MFA-enrolled user on a one-step session reads/writes | Helpers and restrictive policies require `mfa_satisfied()`                                                                                                     | pgTAP 080                   |

## Stage 8 (code) — self-review by the implementing agent

No independent reviewer subagent was available to this agent, so **the independent Stage 8 review is still required** (AGENTS.md / CLAUDE.md) before merging. Self-review notes:

- `SECURITY DEFINER` only where needed (5 RPCs, `catalog_visible_branch_ids`); helpers called from them are invoker functions without API grants. All have `search_path = ''` (guard test passes).
- A concurrent duplicate name can hit the unique index (SQLSTATE 23505) instead of `service_name_taken`; the app then shows the generic error. Acceptable.
- Branch-scoped managers can create business-wide categories and resource types (labels only, capped).
- Refused catalogue writes are not audited or throttled separately (D11-11).
