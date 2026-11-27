# FEAT-018: Platform Business Onboarding

New platform-only workflow: New Business creates a trial tenant, first active branch and
Business Admin invitation atomically through an AAL2-guarded, audited PostgreSQL RPC.

A verified Platform Admin can copy the one-time invitation link directly from the success
screen. In environments with an email delivery provider configured, the normal outbox sends
the invitation as well. **Never send the link to anyone except the intended owner**.
The link is an account-activation secret (7-day expiry, single use).

New owner uses /invite/<token> to create a password and activate tenant membership.
Platform-generated first-owner invites are accepted only while the originating platform
grant remains active, the tenant was created by that user and the role is the built-in
Business Admin. Existing staff invitation delegation checks are unchanged.

The existing /app/[tenant]/staff page includes Invite employee, six system roles and
custom roles, branch assignments, and resend/revoke actions. It is the ongoing process
for staff onboarding after the Business Admin accepts the invite.

Security considerations: one-time link must not be logged, cached, persisted to the client,
or exposed to anyone without a verified platform admin session. The initial onboarding
screen shows it once after successful creation.
