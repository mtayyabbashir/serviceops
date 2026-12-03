-- Preserve immutable event identifiers for deduplication without coupling independent
-- delivery history to the audit table's existing two-year retention policy.
-- Both queues persist their event snapshots; no runtime consumer reads the parent audit row.
-- Queue inserts remain restricted to internal functions; uniqueness and tenant FKs remain.
alter table public.workflow_runs drop constraint workflow_runs_audit_id_fkey;
alter table public.integration_deliveries drop constraint integration_deliveries_audit_id_fkey;
comment on column public.workflow_runs.audit_id is 'Immutable source audit event identifier; retained for deduplication after audit retention purge.';
comment on column public.integration_deliveries.audit_id is 'Immutable source audit event identifier; retained for deduplication after audit retention purge.';
