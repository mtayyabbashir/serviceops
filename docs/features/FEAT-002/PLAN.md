# FEAT-002: Implementation Plan

- [x] Spec folder (REQUIREMENT, FSD, TSD, SECURITY_REVIEW)
- [x] Migration `foundation_schema`: tables, constraints, composite FKs, indexes, triggers (updated_at, profile on signup, assignment consistency, audit immutability incl. TRUNCATE)
- [x] Migration `authorization_helpers`: set-returning tenant helpers, boolean helpers, platform aal2 check, audit writer (service_role), rate limiter (+ service_role wrapper)
- [x] Migration `rls_policies`: privilege narrowing, column grants on profiles, per-command policies
- [x] Migration `permission_catalogue_and_system_roles`: 45 codes, 6 system roles, grants, system-role protection
- [x] Synthetic seed with 9 personas across 3 tenants; verified real password login + Data API isolation
- [x] pgTAP `010_tenancy_rls` (58 assertions) + guard suite (13); mutation checks
- [x] Unit test: SQL ↔ TS permission catalogue sync
- [x] Generated types + CI drift check
- [x] Independent review (Stage 8) and fixes (forward-only hardening migration)
- [x] Docs: DATABASE.md, ENVIRONMENTS.md, PERMISSIONS.md, RISK_REGISTER, TRACEABILITY, CHANGELOG, VERIFICATION, STATUS
- [ ] Commit, push branch (PR after PR #1 merges, since this branch is stacked on it)
