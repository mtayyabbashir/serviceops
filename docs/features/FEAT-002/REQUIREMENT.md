# FEAT-002: Tenancy & Database Foundation: Requirement

**Wave:** 1 · **Approved scope:** ROADMAP Wave 1, DATABASE.md §2–5 (PO approval 2026-11-25)

## Business objective

Create the secure data foundation every later feature relies on: businesses (tenants), branches, user profiles, memberships, roles and permissions, platform administrators, and a tamper-proof audit log. One business's data must never be visible to another, and a suspended person must lose access immediately.

## Actors

Platform admin · business members (any role) · signed-out visitors (no access) · system (migrations, server jobs).

## In scope

Tables `tenants`, `branches`, `profiles`, `platform_admins`, `memberships`, `permissions`, `roles`, `role_permissions`, `membership_roles`, `audit_events`, `private.rate_limits`; authorization helper functions; RLS policies; system role templates per PERMISSIONS.md §2; audit writer; rate limiter; synthetic local seed; generated TypeScript types; pgTAP tests per persona.

## Out of scope (later features)

Login and screens (FEAT-003), role/user management RPCs and UI (FEAT-004/005), invitations (FEAT-006), email tables (FEAT-007), tenant provisioning RPC and bootstrap script (FEAT-008).

## Business rules

BR-TN-01 (unique business names), BR-TN-02 (suspended tenant blocks member access), BR-ID-06 (suspension effective on next request), BR-ID-07 (platform admin separate grant requiring MFA), BR-RL-04 (system roles protected), BR-WF-06 (closing after opening), DATABASE.md §8 retention (audit 2 years).

## Assumptions

- A1: Role assignment, membership changes and tenant creation happen only through RPCs built in FEAT-004/005/008; FEAT-002 creates no direct write paths for them.
- A2: Profile names may be prefilled from invitation data later; `user_metadata` is never used for authorization.
- A3: Local seed users use a documented local-only password; the seed never runs remotely.
