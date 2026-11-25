# FEAT-006: Functional Specification

| ID        | Requirement                                                                                                                                                                                               |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-006-01 | People with `user.invite` open **Team & users → Invite employee**: first name, last name, email, role, branch (branch roles), optional personal message (≤ 500, plain text).                              |
| FR-006-02 | The role list shows only role/branch combinations the inviter may delegate (D6-1, D6-2); the server applies the same rule.                                                                                |
| FR-006-03 | Refused: active member (`already_member`), suspended/deactivated member (`member_inactive`), a second pending invitation for the same email in the business (`invitation_pending`), invalid input.        |
| FR-006-04 | The invitee receives the FEAT-007 invitation email with a link `${APP_URL}/invite/<token>`, valid 7 days, single use.                                                                                     |
| FR-006-05 | The invitation page (GET) shows business, role (with branch), inviter, masked email and **Accept**; opening it changes nothing.                                                                           |
| FR-006-06 | Accept as a new person → account created, signed in, `/onboarding/password` (name + password with the password policy) → workspace.                                                                       |
| FR-006-07 | Accept with an existing account → sign in as that email (MFA step if enrolled) → back to the page → Accept → membership added; other memberships untouched. Another signed-in email is refused.           |
| FR-006-08 | Expired, revoked, already used and invalid links show a neutral state page with no detail about the email or business.                                                                                    |
| FR-006-09 | Team page lists pending and recent invitations with status, email delivery status, expiry and inviter; **Resend** (new link, old link invalid) and **Revoke** where the viewer may manage the invitation. |
| FR-006-10 | Pending invitations past their expiry become `expired` (job) and can be re-invited.                                                                                                                       |
| FR-006-11 | Every create, resend, revoke, acceptance, refused acceptance and expiry is audited; refused delegation attempts are audited as `access.invitation.denied`.                                                |
| FR-006-12 | Team page shows the current members read-only (name, roles with branch, status, member since) for `user.view` holders.                                                                                    |

## Acceptance criteria

| ID        | Given / When / Then                                                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AC-006-01 | Given a Business Admin, when they invite a receptionist for a branch, then a pending invitation exists, the email arrives in Mailpit, and only the token hash is stored. |
| AC-006-02 | Given the email link, when opened (GET), then nothing changes; the page shows business, role, inviter and masked email.                                                  |
| AC-006-03 | Given a new person, when they accept and set a valid password, then they land in the workspace with exactly one membership and the invited role/branch.                  |
| AC-006-04 | Given an accepted link, when reused, then it shows "already used" and the database refuses it.                                                                           |
| AC-006-05 | Given a weak password, when submitted, then the policy message is shown and nothing changes.                                                                             |
| AC-006-06 | Given an existing account, when the invitee signs in as the invited email and accepts, then the new membership is added and the existing one stays active.               |
| AC-006-07 | Given a revoked, expired or unknown token, when opened or accepted, then it is refused with a neutral state.                                                             |
| AC-006-08 | Given a session for another email, when the invitation is opened, then accepting is refused with "Sign out and continue".                                                |
| AC-006-09 | Given a Branch Manager, then only delegable roles and their own branch are offered; a tampered request for Business Admin is refused by the database and audited.        |
| AC-006-10 | Given a user of another business or without `user.invite`, when they call the RPCs, then `forbidden`; they see no invitations.                                           |
| AC-006-11 | Given resend within 10 minutes or after 5 sends, then refused; otherwise the token rotates and the unsent old email is cancelled.                                        |
| AC-006-12 | Given D-07 (admin MFA required) and an aal1 session, when inviting, then refused; with aal2 allowed.                                                                     |
