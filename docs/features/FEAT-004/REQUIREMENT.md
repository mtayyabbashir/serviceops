# FEAT-004: Roles & Permissions: Requirement

**Wave:** 1 · **Design:** [docs/PERMISSIONS.md](../../PERMISSIONS.md) · **Prototype:** `permissionsPage()` / `openRoleEditor()` (v1.2 custom roles)

## Business objective

Businesses can define their own staff roles, for example a "Senior Receptionist" or a mobile-only booking role, without engineering help. They choose exactly which actions each role may perform, while never being able to grant more access than the administrator holds.

## Actors

Business Admin (holds `role.manage`) · members with `role.view` · everyone else (no access).

## Scope

Roles & permissions screen (directory of system and custom roles, permission matrix), create/edit/archive/restore custom roles, delegation and safety rules enforced in the database, audit events.
**Out of scope:** assigning roles to people (FEAT-005 user management), invitations (FEAT-006).

## Decisions taken under D-13 (Product Owner can overrule)

| ID    | Decision                                                                                                                                                                                                       |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D4-1  | Only holders of `role.manage` create, edit, archive or restore custom roles. By default that is the Business Admin; Branch Managers can view roles (`role.view`) but not change them.                          |
| D4-2  | A custom role may only contain permissions the editor holds in that business (no privilege escalation, BR-RL-05).                                                                                              |
| D4-3  | Custom role names must be unique in the business and may not reuse a built-in role's name (avoids look-alike roles).                                                                                           |
| D4-4  | Archiving a role that is still assigned is refused (prototype rule BR-RL-03); archived roles can be restored.                                                                                                  |
| D4-5  | Mobile-mode roles cannot include high-privilege permissions (BR-RL-02; already enforced by the database).                                                                                                      |
| D4-6  | At most 50 active custom roles per business (abuse limit; raise later if a customer needs it).                                                                                                                 |
| D4-7  | Edits use optimistic versioning: saving a role someone else changed meanwhile is refused with a clear message.                                                                                                 |
| D4-8  | While admin MFA is required (D-07), changing roles needs a two-step-verified session (`role.manage` is high-privilege).                                                                                        |
| D4-9  | (after Stage 8 review M1) Only people who hold `role.manage` **business-wide** (an organization-scoped role) manage custom roles, and every permission they put in a role must be one they hold business-wide. |
| D4-10 | (after review M2) A role can be edited, archived or restored only by someone who holds every permission it already contains.                                                                                   |
| D4-11 | (after review m4) Custom roles and their permissions are visible only to people who can view, manage or assign roles or view the team, plus each person's own roles.                                           |
