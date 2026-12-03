# Technical specification

Two RLS tables data_import_runs and data_retention_policies. Scoped preview/commit, save policy/preview count and platform metrics RPCs. Verified MFA and organization settings plus customer permission for imports and retention. Platform admin gate for aggregate metrics. Customer RPC remains authority for writes; transaction rollback on conflict. Metadata-only history projection; fingerprint inaccessible. UI /app/[tenant]/data-management and /platform/platform_analytics.
