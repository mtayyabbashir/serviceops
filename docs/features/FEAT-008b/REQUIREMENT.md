# FEAT-008b: "Onboard new business" wizard: Requirement

**Wave:** 1 · **Design:** [USER_ONBOARDING.md §7](../../USER_ONBOARDING.md), ROADMAP D-14 · **Depends on:** FEAT-008a (platform console), FEAT-006 (invitations), FEAT-007 (outbox), FEAT-010 (settings/branch rules), FEAT-011 (catalogue) · **Prototype:** `onboardWizard()`, `tenantsPage()` "Onboard new business"

## Business objective

A platform admin can sign up a new customer business in one guided step: the business, its first branch with opening hours, its plan and (optionally) a first bookable service and resource are created together, and the owner receives an email invitation to become the business's Business Admin. The platform admin never becomes a member of the business.

## Actors

Platform admin (aal2, verified authenticator, active grant) · business owner (invitee) · everyone else (refused).

## Scope

- "Onboard new business" button in the Business directory opens the prototype's 3-step wizard (step dots kept): 1 identity (name, industry, owner name + email, phone) → 2 first branch, city, address, plan, hours → 3 optional starter service (name, duration, price) and resource.
- `provision_tenant(...)`: one transaction, platform-only, audited, rate-limited, idempotent for double submits.
- Owner invitation through FEAT-006's token/outbox mechanism; acceptance and password set-up are FEAT-006's flow.
- Directory: "owner invited" status with email delivery hint until accepted; "Resend invite" (audited), re-issuing an expired/revoked invitation.

**Out of scope:** entering the new workspace (D8-5), billing/subscriptions, custom slugs, more than one branch/service in the wizard, correcting the owner email after onboarding (see STATUS).

## Decisions under D-13 (Product Owner can overrule)

| ID     | Decision                                                                                                                                                                                                                                                                                                         |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D8b-1  | The wizard is a modal over the Business directory (prototype markup, step dots, eyebrow, Back/Cancel/Continue, "Create business workspace"). The prototype's simulated text is replaced by what really happens; the admin is NOT switched into the new workspace (D8-5).                                         |
| D8b-2  | The slug is generated in the database from the name (ASCII letters/digits and dashes, ≤ 40 characters, `-2`, `-3`… on collision). The admin can't choose it.                                                                                                                                                     |
| D8b-3  | Industry comes from the prototype list (11 values) and is checked in the database. Plan as FEAT-008a. New businesses start in `trial`. Settings are the full FEAT-010 defaults with the branch's hours as default hours (valid under the CHECK).                                                                 |
| D8b-4  | FEAT-006 acceptance re-checks that the sender can still delegate the role. A platform-issued owner invitation (`invitations.issued_by_platform`) is also accepted while its sender still holds an active (non-revoked, not banned/deleted) platform grant. Revoking the grant invalidates links that admin sent. |
| D8b-5  | The owner email and the invitation page show the sender as "The ServiceOps team" (not the platform admin's personal name) while the sender is not a member.                                                                                                                                                      |
| D8b-6  | Double submit: the wizard sends one request id per opening; a repeat by the same admin returns the first business (`already_provisioned`) without a second email. Another admin can't replay the id.                                                                                                             |
| D8b-7  | An active platform admin's address can't be invited as an owner (keeps D8-5 true by construction).                                                                                                                                                                                                               |
| D8b-8  | The prototype's single "Primary owner name" field is split into first name (first word) and last name (rest) for the invitation; the owner can change both when setting a password.                                                                                                                              |
| D8b-9  | Step 3 is optional: an empty service name skips the service; "None" skips the resource. The service goes into category "General", is offered at the first branch, online-bookable, and requires the chosen resource type; the resource is "<Type> 01", capacity 1 (FEAT-011 rules and helpers).                  |
| D8b-10 | Limits: 20 provisions/hour and 30 owner resends/hour per admin in the database (successful operations); every attempt also counts against the console's 60 writes/hour (`platform:attempt:<user>`). Resend keeps FEAT-006's limits (5 sends, 10 minutes apart).                                                  |
