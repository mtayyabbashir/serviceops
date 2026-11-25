# FEAT-007: Plan

| Step | Work                                                                                   | Status  |
| ---- | -------------------------------------------------------------------------------------- | ------- |
| 1    | Decisions D7-1..14; requirement, FSD, TSD, security review (Stages 1–4)                | done    |
| 2    | Migration `…_feat007_email_outbox.sql`, types regenerated                              | done    |
| 3    | pgTAP 080; mutation check (status ranking disabled → 2 failures)                       | done    |
| 4    | `src/modules/email` (service, templates, providers, signatures), routes, env           | done    |
| 5    | Unit tests (43); mutation check (escaping disabled → 4 failures)                       | done    |
| 6    | E2E `email.spec.ts` (Mailpit delivery, invitation, webhooks, SKIP LOCKED)              | done    |
| 7    | Docs, traceability, changelog; branch pushed                                           | done    |
| 8    | Independent review (Stage 8) and fixes (`…_feat007_review_hardening.sql`, pgTAP 085)   | done    |
| 9    | PR, merge on green, staging migration; Resend domain/key/webhook (Product Owner, D-08) | pending |
