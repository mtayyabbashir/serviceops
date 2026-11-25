# Risk Register

Likelihood (L) and Impact (I): 1 low – 3 high. Owner: PO = Product Owner, ENG = engineering (AI agents + reviewer).

| ID   | Risk                                                                      | L   | I   | Mitigation                                                                                               | Owner  | Status              |
| ---- | ------------------------------------------------------------------------- | --- | --- | -------------------------------------------------------------------------------------------------------- | ------ | ------------------- |
| R-01 | Incomplete RLS exposes one tenant's data to another                       | 2   | 3   | Deny-by-default, helper functions, generated cross-tenant pgTAP suite per table, review gate             | ENG    | Open                |
| R-02 | Visual drift while porting the prototype                                  | 2   | 2   | Verbatim CSS, markup-faithful components, screenshot regression vs baseline                              | ENG    | Open                |
| R-03 | Double booking or overpayment under concurrency                           | 2   | 3   | Exclusion constraints, row locks, parallel tests                                                         | ENG    | Open (Wave 2)       |
| R-04 | Email not delivered (unverified domain, Free-tier 100/day cap)            | 2   | 2   | Verified subdomain, delivery tracking, upgrade to Resend Pro when needed                                 | PO/ENG | Open                |
| R-05 | Medical tenants store patient data without a legal assessment             | 2   | 3   | D-11 legal review before onboarding clinics with real patients; data minimization                        | PO     | Open                |
| R-06 | Supabase legacy API keys removed (late 2026)                              | 2   | 2   | Use publishable/secret keys from the start                                                               | ENG    | Mitigated by design |
| R-07 | Free-tier services used for commercial production                         | 2   | 2   | Pro plans at launch (D-02)                                                                               | PO     | Open                |
| R-08 | Single founder holds all production access (bus factor, account takeover) | 2   | 3   | MFA on GitHub/Supabase/Vercel/Resend accounts, recovery codes stored offline, second admin later         | PO     | Open                |
| R-09 | AI-generated code contains subtle security defects                        | 2   | 3   | Mandatory tests, independent review stage, CodeQL/Gitleaks, human approval for security-sensitive merges | ENG/PO | Open                |
| R-10 | Scope creep from the 227-feature blueprint                                | 3   | 2   | Waves, explicit pilot scope (D-09)                                                                       | PO     | Open                |
| R-11 | Postgres-based rate limiter insufficient under attack                     | 1   | 2   | Supabase Auth limits + Vercel WAF + Upstash upgrade path                                                 | ENG    | Accepted            |
| R-12 | No penetration test before launch                                         | 2   | 2   | Schedule an external test before onboarding paying customers                                             | PO     | Open                |
