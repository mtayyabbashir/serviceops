# User Invitation & Onboarding (FEAT-006), implemented

> Implemented by FEAT-006 (see [features/FEAT-006](features/FEAT-006/REQUIREMENT.md), decisions D6-1..21). Where this page and the implementation differ, the notes below describe the implementation.

Invitation-only onboarding for staff and business owners. The design rationale is in [decisions/ADR-0004-invitation-mechanism.md](decisions/ADR-0004-invitation-mechanism.md).

## 1. Why not only Supabase's built-in invite?

Supabase's `inviteUserByEmail` is used as the reference, but it alone cannot meet the requirements (verified against official docs, 2026-11-25):

| Need                                                      | Supabase invite alone                                                                                               |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 7-day validity                                            | Link lifetime = the project-wide email OTP expiry (default 1 h, also used by password recovery; > 24 h discouraged) |
| Invite an **existing** user to a second business          | Returns an error for an existing confirmed user                                                                     |
| Bind invitation to tenant + role, revoke it, track status | Not modelled (only `user_metadata`, which is user-editable and must not carry privileges)                           |
| PKCE / scanner resistance                                 | PKCE is not supported for invites                                                                                   |

**Design:** an application `invitations` record (tenant, role, branch, expiry, status) with a single-use, high-entropy token whose SHA-256 hash is stored. When the invitee accepts, Supabase Auth creates or verifies the identity and issues the session. Supabase remains the authority for identity, passwords and sessions. The invitation token only proves receipt of the email (the same guarantee a Supabase invite link gives) and is exchanged once.

## 2. Invite User screen (NEW-09)

Opened from **Team & users → Invite user** (prototype button styles, modal pattern).

| Field                 | Rules                                                                                                                                                                       |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First name, Last name | Required, 1–80 chars, trimmed                                                                                                                                               |
| Email                 | Required, RFC-valid, ≤ 254 chars, normalized lowercase; not already an _active_ member of this tenant                                                                       |
| Organization          | Fixed to the current tenant (platform admins choose a tenant only in the platform console)                                                                                  |
| Role                  | Dropdown limited to roles the inviter **may delegate** (every permission of the role ⊆ the inviter's permissions; system `business_admin` only by Business Admins/platform) |
| Branch                | Required if the role scope is `branch`; limited to branches the inviter manages                                                                                             |
| Personal message      | Optional, ≤ 500 chars, plain text (escaped in the email)                                                                                                                    |

## 3. Workflow

```mermaid
sequenceDiagram
  actor Admin
  participant SA as inviteUser (Server Action)
  participant DB as Postgres RPC create_invitation
  participant OB as Email outbox
  participant R as Resend
  actor Invitee
  participant AC as /invite/[token]
  participant AUTH as Supabase Auth (admin, server-only)
  Admin->>SA: form (name, email, role, branch, message)
  SA->>SA: getUser(), Zod, attempt limit; invitation_configure(origin, TTL) as service_role
  SA->>DB: create_invitation(...) as the inviter (aal checked in the DB; 20/h per inviter, 100/day per tenant)
  DB->>DB: has_permission('user.invite'), role delegable, branch in scope,<br/>not active member, no other pending (unique index)
  DB->>DB: token generated here; insert invitation(token_hash, expires_at = now()+TTL ≤ 7d), audit,<br/>outbox row with the link (same transaction; the token is never returned)
  DB-->>SA: result + invitation id (refusals returned and audited)
  SA->>OB: deliver after the response (after()), daily worker as fallback
  OB->>R: send (Idempotency-Key = email_message.id)
  R-->>Invitee: branded invitation email
  Invitee->>AC: GET link (scanners may also GET: no side effects)
  AC-->>Invitee: org, role, inviter, masked email, [Accept]
  Invitee->>AC: POST Accept
  alt No account for this email
    AC->>AUTH: admin.createUser(email confirmed, no password), generateLink('magiclink') then verifyOtp
    AUTH-->>AC: session cookies for the invited email
    AC->>DB: accept_invitation(token_hash, user_id) as service_role
    AC-->>Invitee: /onboarding/password (set name + password)
  else Account exists
    AC-->>Invitee: sign in as <masked email> (returns here after login)
    Invitee->>AC: POST Accept (signed in)
    AC->>DB: accept_invitation(token_hash, user_id) as service_role (after getUser() and the MFA step)
  end
  DB->>DB: lock invitation, check pending, not expired, auth email = invitation email,<br/>sender still allowed to delegate this role/branch, insert membership + role from the invitation row,<br/>mark accepted, audit
  AC-->>Invitee: redirect /app/[tenant] (role's landing page; mobile roles → Quick booking)
```

Notes:

- Role, tenant and branch come **only from the invitation row**, never from the URL or form. URL tampering is therefore impossible by construction.
- `accept_invitation` is a **service-role** function: the server passes the token hash and the id of the Auth user it verified (`getUser()` for an existing session, or the account it just created). The function compares that user's confirmed email in `auth.users` with the invitation email. A different signed-in account is refused before that, with _"This invitation was sent to j•••@example.com … Sign out and continue."_
- At acceptance the delegation rule is evaluated again for the person who sent the current link (`last_sent_by`); if they were demoted or left, the invitation is refused (`inviter_no_longer_authorised`) until someone entitled resends it.
- Verified in implementation: admin `createUser` + `generateLink('magiclink')` + `verifyOtp` work with public sign-ups disabled. An account without a password or authenticator (an interrupted earlier acceptance) gets the same one-time session; any other existing account must sign in.
- Accepting creates a membership for the **new** tenant without touching the user's password or other memberships.

## 4. Invitation lifecycle

```mermaid
stateDiagram-v2
  [*] --> pending: created
  pending --> pending: resent (new token, old token invalid, expiry reset)
  pending --> accepted: accept_invitation
  pending --> revoked: admin revokes
  pending --> expired: expires_at passed (on access or nightly job)
  accepted --> [*]
  revoked --> [*]
  expired --> [*]
```

- **Resend:** permission `user.invite`; rotates the token (old links stop working); max 5 sends per invitation and 1 per 10 minutes; resets `expires_at`.
- **Revoke:** sets `revoked`; old links show the invalid state. A revoked or expired invitation can never create a membership, because `accept_invitation` checks the status under row lock. Previously issued Supabase sessions grant nothing without a membership.
- **Re-invite after expiry/revoke:** allowed (the partial unique index only covers `pending`).
- **Delivery status is separate** (`email_messages.status`): an invitation can be `pending` with delivery `bounced`. The admin list shows both (badge + delivery hint) and offers _Edit email & resend_.

## 5. Failure handling and consistency

Auth, database and email do not share a transaction, so the design makes each step idempotent and recoverable:

| Failure                                          | Behaviour                                                                                                                                                                     |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Double-click / retry of Invite                   | Client idempotency key + partial unique index → returns the existing pending invitation                                                                                       |
| Email provider down                              | Invitation committed; outbox retries with backoff (1 m, 5 m, 30 m, 2 h, 6 h); after max attempts → `failed`, admin sees "Delivery failed – Resend"                            |
| Hard bounce / complaint                          | Webhook marks delivery `bounced`/`complained`, address added to `email_suppressions`; further sends blocked until an admin corrects it                                        |
| Auth user created but `accept_invitation` failed | Idempotent: the user can retry Accept (same token is still pending); a reconciliation job lists auth users created by invitations without a membership after 24 h, for review |
| Membership exists but suspended/deactivated      | Not reactivated by an invitation (D6-8): inviting is refused (`member_inactive`, "Reactivate them instead") and acceptance is refused; reactivation is FEAT-005               |
| Never silently succeed                           | The UI shows _Sent_, _Delivered_, _Delayed_, _Bounced_, _Failed_ from real events only                                                                                        |

## 6. Security controls (summary; full analysis in [THREAT_MODEL.md](THREAT_MODEL.md))

256-bit random token, SHA-256 hashed at rest, single-use, 7-day expiry · token never logged by the application (`Referrer-Policy: no-referrer` on the invite, onboarding and login pages; no analytics on auth routes). **Hosting access logs (Vercel) may record `/invite/<token>` paths**; the app can't filter them. Mitigation: single-use token, expiry ≤ 7 days, rotation on resend, revocation, and log access limited to the Vercel team · GET has no side effects (scanner-safe) · rate limits on create/resend/accept (accept: 10/15 min per IP) · role delegation check in the database · cross-tenant invitations impossible (tenant from membership check) · audit events `invitation.created|resent|revoked|accepted|expired|accept_denied`.

## 7. Business owner onboarding (platform), implemented in FEAT-008b

Platform admin → Business directory → **Onboard new business** (the prototype's 3-step wizard is kept): step 1 identity (name, industry, **owner name + email**), step 2 first branch + hours + plan, step 3 starter service/resource (optional). Finishing calls `provision_tenant(...)` (platform-only RPC, aal2), which creates the tenant, branch, default settings in one transaction (system roles are global, read-only rows with `tenant_id = null`, so nothing is copied), and creates a `business_admin` invitation for the owner. The platform admin does **not** enter the tenant workspace automatically (the prototype's behaviour); support access to tenant data is a separate audited capability (later wave). The owner invitation is marked `issued_by_platform`; acceptance accepts it while the sending platform admin still holds an active grant (D8b-4), and the email/page show "The ServiceOps team" as sender. Optional starter service/resource follow FEAT-011's rules. Details: [FEAT-008b](features/FEAT-008b/REQUIREMENT.md).
