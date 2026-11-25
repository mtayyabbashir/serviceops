# Architecture Decision Records

Format: Context → Options → Decision → Consequences. Status: Proposed | Accepted | Superseded. Copy `../templates/ADR.md` for new records.

| ADR                                          | Title                                                                       | Status   |
| -------------------------------------------- | --------------------------------------------------------------------------- | -------- |
| [0001](ADR-0001-application-framework.md)    | Port the prototype to Next.js 16 + TypeScript, reusing its CSS              | Accepted |
| [0002](ADR-0002-backend-modular-monolith.md) | Backend as a modular monolith inside the Next.js app + PostgreSQL functions | Accepted |
| [0003](ADR-0003-supabase-auth-and-rls.md)    | Supabase Auth + live-membership RLS as the security boundary                | Accepted |
| [0004](ADR-0004-invitation-mechanism.md)     | Application invitation record exchanged for a Supabase session              | Accepted |
| [0005](ADR-0005-email-outbox.md)             | Resend via Supabase SMTP (auth) and API + Postgres outbox (app)             | Accepted |
| [0006](ADR-0006-rate-limiting.md)            | PostgreSQL-backed rate limiting                                             | Accepted |
