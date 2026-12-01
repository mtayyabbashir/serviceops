-- Do not expose the import payload digest or request identity to dashboard readers.
revoke select on public.data_import_runs from authenticated;
grant select(id,tenant_id,row_count,created_at) on public.data_import_runs to authenticated;
