# Development Workflow & Coding Standards

## 1. Feature lifecycle (mandatory for significant changes)

| Stage                  | Output (in `docs/features/FEAT-xxx/`)                                                                               | Gate                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| 1 Requirement analysis | `REQUIREMENT.md`: objective, actors, affected modules, rules, edge cases, assumptions, open questions               | Material ambiguities go to the Product Owner |
| 2 Functional spec      | `FSD.md`: IDs for requirements (FR-), rules (BR-), acceptance criteria (AC-, Given/When/Then), Mermaid flows/states | —                                            |
| 3 Technical spec       | `TSD.md`: schema, ERD, API/RPC contracts, RLS, validation, errors, migration, rollback; ADR if architectural        | —                                            |
| 4 Security assessment  | `SECURITY_REVIEW.md`: STRIDE + ASVS/API Top 10 mapping, mitigations                                                 | High risks need mitigation or PO acceptance  |
| 5 Plan                 | `PLAN.md`: ordered checklist (DB → RPC/RLS → services → UI → tests → docs)                                          | —                                            |
| 6 Implementation       | Code in small commits                                                                                               | —                                            |
| 7 Verification         | `TEST_CASES.md`, `VERIFICATION.md` with real commands/results                                                       | All AC covered                               |
| 8 Independent review   | Review notes in `VERIFICATION.md` (reviewer agent or separate pass, stated honestly)                                | Defects fixed                                |
| 9 Documentation        | Update architecture/DB/API/permissions/traceability/changelog                                                       | —                                            |
| 10 Completion report   | `STATUS.md` + plain-English summary to the PO                                                                       | —                                            |

Templates: [templates/](templates/). Small fixes (typos, dependency bumps, isolated bugs) need only a PR description with verification.

## 2. Coding standards

**TypeScript:** `strict: true`, no `any` (use `unknown` + narrowing), named exports, pure functions in services, `Result`-style typed errors for expected failures (`{ ok: false, code: 'INVITATION_EXPIRED' }`), exceptions only for unexpected ones.
**Structure:** `src/modules/<module>/{schema,service,repository,actions}.ts`; UI components in `src/components`; no Supabase calls from client components except auth helpers.
**Validation:** a Zod schema per input contract, shared by form and server; server always re-validates.
**Errors:** stable error codes (`docs/API.md` when the first custom API exists), user-safe messages, request ID on every server error.
**SQL:** lowercase keywords, explicit columns (no `select *` in RPCs), `security invoker` by default, every function has a pgTAP test.
**UI:** reuse the ported prototype classes; accessible labels; loading, empty and error states for every async view; mobile at 390 px.
**Formatting/linting:** Prettier + ESLint (Next.js + TypeScript rules), enforced in CI.
**Dependencies:** justify each new runtime dependency in the PR; prefer the platform and the standard library.

## 3. Git

See [DEPLOYMENT.md §1](DEPLOYMENT.md#1-branching) and [../CONTRIBUTING.md](../CONTRIBUTING.md).
