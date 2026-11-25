---
name: security-review
description: Perform a STRIDE / OWASP ASVS / API Top 10 security review of a ServiceOps feature or diff and record it in SECURITY_REVIEW.md. Use at Stage 4 (design) and Stage 8 (code review).
---

# Security review

Inputs: the feature's FSD/TSD or the diff; docs/THREAT_MODEL.md (reuse its threat IDs).

Check, at minimum:

- **Authorization:** every server entry point calls `requireUser` + `requirePermission`; every table/RPC has RLS allow/deny + cross-tenant tests; no role-name checks; tenant from verified membership; no privilege from `user_metadata`.
- **Escalation:** role assignment and invitation paths enforce delegation; system roles immutable.
- **Input:** Zod on the server, allow-listed fields (mass assignment), size limits, safe redirects.
- **Secrets:** no secret-key client outside `lib/supabase/admin.ts`; nothing `NEXT_PUBLIC_` that's secret; no tokens/passwords/PII in logs or errors.
- **Abuse:** rate limits on user-triggered actions and emails; pagination caps; idempotency.
- **Integrity:** transactions/locks for invariants; audit events written.
- **Email/webhooks:** escaping, header injection, Svix verification, replay window.
- **Client:** no `dangerouslySetInnerHTML` with user data; CSP compatibility.

Output: a table (threat → mitigation → evidence/test → status) and residual risks. Flag release blockers clearly. Do not claim "secure"; state what was verified.
