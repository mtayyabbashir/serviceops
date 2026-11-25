# FEAT-009: Technical Specification

**Migration:** `supabase/migrations/20261125182643_feat009_audit_viewer.sql` (no table or policy changes).

| Object                                            | Kind                                    | Notes                                                                                                                                                                                                   |
| ------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audit_events_tenant_id_idx (tenant_id, id desc)` | index                                   | keyset paging                                                                                                                                                                                           |
| `public.audit_events_search(...)`                 | plpgsql, STABLE, **SECURITY INVOKER**   | RLS applies. Validates filters (`invalid_filter`), Karachi day bounds, prefix LIKE (validated format), search via `position()` (no user wildcards), `p_before_id` / `p_after_id`, limit ≤ 10,001        |
| `public.audit_actor_names(tenant, ids[])`         | SQL, **SECURITY DEFINER**               | names of the tenant's (former) members, only when `private.has_permission(tenant, 'audit.view')` (MFA + D-07); ≤ 1,000 ids; no emails                                                                   |
| `public.export_audit_events(...)`                 | plpgsql, VOLATILE, **SECURITY DEFINER** | `forbidden` unless audit.view; `rate_limited` after 10/hour (`private.rate_limit_hit`); returns one jsonb array (not capped by PostgREST `max_rows`) with actor names; logs `audit.exported` atomically |

All three are in the reviewed RPC allow-list (`supabase/tests/000_security_guards.test.sql`) and revoked from `anon`.

**App:** `src/modules/audit/`: `labels.ts` (labels, categories), `present.ts` (masking, metadata flattening, actor display, CSV with formula protection; pure), `schema.ts` (Zod filters, page size, export cap), `repository.ts` (server-only RPC calls, keyset cursors), `actions.ts` (`exportAuditCsv` Server Action: Zod, `getUser`, tenant from the verified membership, user-scoped client). Page `src/app/app/[tenant]/audit/page.tsx` (calls `requireWorkspace` itself), client component `src/components/audit/AuditLog.tsx` (prototype markup: `page-head`, `card`, `toolbar`, `data-table`, `modal`, `detail-grid`). The CSV is returned by the action and downloaded as a Blob (Server Actions are POST with Next.js origin checks, so there is no CSRF-able GET export).

`scripts/e2e-docker.sh` now passes `E2E_PORT`, `E2E_DB_URL` and `E2E_MAILPIT_URL` into the container (parallel local stacks).
