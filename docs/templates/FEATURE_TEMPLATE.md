# Feature folder template

Create `docs/features/FEAT-xxx/` with the files below (copy the sections; delete guidance lines).

## REQUIREMENT.md

Feature ID & name · Business objective · Actors · Affected modules/screens · Business rules (BR-) · Dependencies · Edge & exception cases · Security/privacy implications · Assumptions · Open questions

## FSD.md

Problem statement · Scope / Out of scope · Roles · Preconditions / Postconditions · Functional requirements (FR-xxx-nn) · User stories · Process flow (Mermaid) · Alternative & exception flows · Field specifications (name, type, required, validation, source) · Statuses & transitions (Mermaid) · Permissions · Notifications · Audit events · Reporting · Acceptance criteria (AC-xxx-nn, Given/When/Then) · Assumptions · Open questions

## TSD.md

Solution overview · Architectural impact · Frontend components · Backend modules · Schema changes + ERD · RPC/API contracts (request/response/errors) · AuthN/AuthZ · RLS policies · Validation · Transactions & concurrency · Integrity constraints · Integrations · Error handling · Logging & audit · Performance · Migration & backward compatibility · Deployment · Test strategy · Rollback/recovery

## SECURITY_REVIEW.md

Assets · Trust boundaries · STRIDE table (threat, mitigation, ASVS/API ref, test) · Residual risks

## PLAN.md

Scope · Dependencies · Ordered task checklist (DB, RPC/RLS, services, UI, email, security, tests, docs, deploy) · Files affected · Risks/blockers

## TEST_CASES.md

TC-ID · linked AC/BR · type (unit/db/e2e/security) · steps · expected

## VERIFICATION.md

Commands run + actual output summaries · AC coverage table · skipped tests and reasons · independent review findings and fixes

## STATUS.md

Current stage · Completed · Pending · Current task · Next task · Files modified · Migrations · Verification state (implemented / locally verified / staging verified / production ready / deployed) · Known limitations · Outstanding decisions
