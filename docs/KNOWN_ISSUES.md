# Known Issues

| ID | Issue | Impact | Workaround / plan |
|---|---|---|---|
| KI-01 | Prototype Python Playwright tests not run in the audit environment | Baseline relies on the 2 Node tests + screenshot capture | Replaced by the TS Playwright suite in FEAT-001 |
| KI-02 | Platform facts were verified via official-domain search summaries, not full page reads (nextjs.org/supabase.com weren't fetchable from the audit environment) | Small risk of outdated details | Re-confirm each fact in the relevant feature TSD at implementation time |
