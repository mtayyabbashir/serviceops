# Security review

No direct authenticated writes or anonymous reads. Import payload not persisted except created customer records and private digest. No raw PII in audit or cross-tenant platform metrics. Existing customer export escapes spreadsheet formulas. No scheduled data deletion or external warehouse connector. Advisor reported authenticated SECURITY DEFINER executable warning; guarded RPCs still require independent review. Positive aged retention candidate test not verified due to existing updated_at trigger. No production release.
