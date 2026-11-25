---
name: feature-lifecycle
description: Orchestrate a ServiceOps feature through the 10-stage lifecycle (requirement → FSD → TSD → security → plan → build → test → review → docs → report). Use for any new business requirement or significant change.
---

# Feature lifecycle orchestrator

1. **Context:** read AGENTS.md, docs/PROJECT_CONTEXT.md, PLAN.md, docs/features/README.md; run `git status`.
2. **ID:** take the next FEAT number from docs/features/README.md; create `docs/features/FEAT-xxx/` from docs/templates/FEATURE_TEMPLATE.md.
3. **Stages 1–5:** write REQUIREMENT, FSD (IDs FR-/BR-/AC-, Given/When/Then, Mermaid), TSD (schema, RLS, RPC contracts, migration, rollback), SECURITY_REVIEW (use the `security-review` skill), PLAN (checklist). Inspect existing code and the prototype (`prototype/`) before designing. Ask the Product Owner only about material business ambiguities; record low-risk assumptions.
4. **Stage 6:** implement in small commits on `feat/FEAT-xxx-*`. DB work follows the `supabase-rls` skill; UI ports follow the `frontend-port` skill.
5. **Stage 7:** write TEST_CASES; run lint, typecheck, unit, pgTAP and e2e; paste real results in VERIFICATION. Never fabricate.
6. **Stage 8:** independent review (reviewer subagent if available, otherwise a separate pass), covering requirement compliance, security, RLS, performance, regressions and tests. Fix findings in scope.
7. **Stage 9:** update affected docs, TRACEABILITY, CHANGELOG, PLAN, STATUS.
8. **Stage 10:** report to the PO in plain English: requested, delivered, DB/API changes, security controls, tests and results, limitations, risks, manual verification steps, readiness level (implemented / locally verified / staging verified / production ready / deployed).

Stop and ask for approval before anything in AGENTS.md "Requires explicit Product Owner approval".
