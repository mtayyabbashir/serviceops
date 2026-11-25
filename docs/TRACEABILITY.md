# Traceability Matrix: Foundation (Wave 1)

Links requirements → screens → services → entities → permissions → tests. Test IDs are reserved now and filled in each feature's TEST_CASES.md. Status: D = designed, I = implemented, V = verified.

| Req | Requirement | Screens | Service / interface | Entities | Permissions | Planned tests | Status |
|---|---|---|---|---|---|---|---|
| FR-003-01 | Staff sign in with email + password | NEW-01 | identity.login (SA), proxy.ts | auth.users, profiles, audit_events | — | E2E-AUTH-01..04, UNIT-REDIRECT-01 | D |
| FR-003-02 | Password recovery, enumeration-safe | NEW-02 | identity.recover, /auth/confirm | auth.users | — | E2E-AUTH-05..07 | D |
| FR-003-03 | Protected routes & session expiry | all /app | proxy.ts, requireUser | — | authenticated | E2E-AUTH-08..09, DB-RLS-ANON-* | D |
| FR-003-04 | Account states (suspended/deactivated) block access | NEW-05 | tenancy.resolve, RLS helpers | memberships | — | DB-RLS-STATUS-*, E2E-AUTH-10 | D |
| FR-003-05 | Profile, change password, TOTP MFA | NEW-07 | identity.profile, mfa | profiles, auth.mfa_factors | — | E2E-AUTH-11..13 | D |
| FR-004-01 | Permission-based access with system roles | SCR-26, nav | access.* | permissions, roles, role_permissions, membership_roles | role.view | DB-RLS-PERM-*, UNIT-PERM-* | D |
| FR-004-02 | Custom roles without escalation | SCR-26 | RPC save_role | roles, role_permissions | role.manage | DB-RPC-ROLE-01..06 | D |
| FR-005-01 | List/search/filter members | NEW-09, SCR-13 | users.list (view member_directory) | memberships, profiles | user.view | DB-RLS-USER-*, E2E-USER-01 | D |
| FR-005-02 | Suspend/reactivate/deactivate, last-admin guard | NEW-09 | RPC set_membership_status | memberships, audit_events | user.suspend, user.manage | DB-RPC-MEM-01..08, E2E-USER-02 | D |
| FR-005-03 | Change roles (delegable only) | NEW-09 | RPC assign_roles | membership_roles | role.assign | DB-RPC-ROLE-07..10 | D |
| FR-006-01 | Invite user with role/branch | NEW-09 | onboarding.invite → RPC create_invitation | invitations, email_messages | user.invite | DB-RPC-INV-01..08, E2E-INV-01 | D |
| FR-006-02 | Accept invitation (new user) | NEW-03 | /invite/[token], RPC accept_invitation, admin generateLink | invitations, memberships | token | E2E-INV-02, DB-RPC-INV-09..14 | D |
| FR-006-03 | Accept invitation (existing user, second tenant) | NEW-03 | same | memberships | token + session | E2E-INV-03 | D |
| FR-006-04 | Resend / revoke / expire | NEW-09, NEW-04 | RPCs resend/revoke, nightly job | invitations | user.invite | DB-RPC-INV-15..20, E2E-INV-04 | D |
| FR-007-01 | Auth emails via Resend SMTP | — | Supabase config, templates | — | — | Manual-STG-EMAIL-01 | D |
| FR-007-02 | Transactional email with outbox, retries, webhooks | — | email.* , /api/webhooks/resend, cron | email_messages, email_events, email_suppressions | server-only | UNIT-EMAIL-*, INT-WEBHOOK-01..05 | D |
| FR-008-01 | One-time platform admin bootstrap | — | scripts/bootstrap | platform_admins, audit_events | operator | INT-BOOT-01..03 | D |
| FR-008-02 | Platform provisions tenant + owner invitation | SCR-02 | RPC provision_tenant | tenants, branches, invitations | platform (aal2) | DB-RPC-TEN-01..05, E2E-PLAT-01 | D |
| FR-009-01 | Append-only audit of security events | SCR-29 | private.log_audit_event | audit_events | audit.view | DB-AUDIT-01..04 | D |
| NFR-SEC-01 | Cross-tenant isolation on every table | all | RLS | all | — | DB-RLS-XTENANT-* (generated per table) | D |
