# FEAT-001: Security Review (Stage 4)

| Threat (THREAT_MODEL ref)       | Mitigation in FEAT-001                                                                                                          | Evidence                     | Status   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | -------- |
| T16 secret exposure             | No secrets used; `.env*` ignored; Gitleaks in CI                                                                                | `.gitignore`, `security.yml` | Designed |
| T22 supply chain                | Lockfile installs (`--frozen-lockfile`), Dependabot, actions pinned to SHAs, minimal runtime deps (next, react, react-dom, zod) | `package.json`, workflows    | Designed |
| T3 XSS                          | React escaping; the only raw HTML is static icon constants                                                                      | `icons.ts` review            | Designed |
| Clickjacking                    | `X-Frame-Options: DENY` (+ `frame-ancestors` with the CSP in FEAT-003)                                                          | e2e header test              | Designed |
| Info disclosure via dev tooling | `/dev/ui` returns 404 in production builds                                                                                      | e2e test                     | Designed |
| Untrusted PR code in CI         | `pull_request` trigger, read-only token, no secrets in PR jobs                                                                  | workflows                    | Designed |

## Stage 8 independent review (2026-11-25)

An independent reviewer agent reviewed the working tree (findings and fixes in VERIFICATION.md). Its two blockers (CI formatting of `next-env.d.ts`; ineffective function-privilege revoke) were confirmed by reproduction and fixed.

Residual: CSP is deferred to FEAT-003 (A2). The CI workflows have not run on GitHub yet (no repository connected). CodeQL runs without uploading to GitHub's code-scanning dashboard (that needs the paid Code Security add-on on private repositories); the job fails on any finding and keeps the SARIF report as an artifact.
