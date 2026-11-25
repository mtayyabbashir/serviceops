# ADR-0004: Invitation mechanism

**Status:** Accepted (PO, 2026-11-25) · **Date:** 2026-11-25

## Context

The brief prefers Supabase's invitation mechanism and asks to avoid unnecessary custom tokens. Official docs (checked 2026-11-25) show: invite link lifetime = the project-wide email OTP expiry (default 1 h, shared with recovery; >24 h discouraged); `inviteUserByEmail` errors for existing confirmed users; PKCE is unsupported for invites; and invitation context would sit in user-editable `user_metadata`.

## Options

| Option                                                                                              | Validity                              | Existing users                   | Revocation/tenant binding    | Notes                                                                                                                                   |
| --------------------------------------------------------------------------------------------------- | ------------------------------------- | -------------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| A. Supabase invite only (+ app invitations table for status)                                        | ≤ 24 h, also lengthens recovery links | Separate path anyway             | Status checked at activation | Simpler; poor UX for staff who open email days later; any OTP-expiry increase weakens recovery                                          |
| **B. App invitation token (hashed, single-use, 7 days) exchanged for a Supabase session on Accept** | 7 days (configurable)                 | Same flow (sign in, then accept) | Native                       | One custom token, used only to prove receipt of the email; Supabase still creates the identity, stores the password and issues sessions |

## Decision (proposed)

Option B, with: a 256-bit token, SHA-256 at rest, single-use under row lock, GET without side effects, rate limiting and audit. The invitation email is sent by the application through Resend (not the Supabase invite template).

## Consequences

Slightly more code (`accept_invitation` RPC, accept page), fully testable. If the Product Owner prefers A, invitations would expire in ≤ 24 h and admins would resend more often.
