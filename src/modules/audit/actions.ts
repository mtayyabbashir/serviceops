'use server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { recordAccessDenied } from '@/modules/access/audit';
import { getWorkspace } from '@/modules/tenancy/context';
import { toCsv, type AuditEventRow } from './present';
import { filterArgs } from './repository';
import { auditFilterSchema, EXPORT_MAX_ROWS, exportInputSchema } from './schema';

export interface ExportResult {
  ok: boolean;
  error?: string;
  csv?: string;
  filename?: string;
  rows?: number;
  truncated?: boolean;
}

const ERRORS: Record<string, string> = {
  forbidden: 'You don’t have permission to export the activity log.',
  rate_limited: 'You have exported the activity log many times this hour. Please try again later.',
  invalid_filter: 'Some filters are not valid. Clear the filters and try again.',
};

/**
 * CSV export of the current filter (UI-04: permissioned and audited). The database function checks
 * audit.view (aal2 under D-07), applies the rate limit, reads at most 10,001 rows of the caller's
 * tenant and records `audit.exported` in the same transaction. Masking happens here, server-side.
 */
export async function exportAuditCsv(input: unknown): Promise<ExportResult> {
  const parsed = exportInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Something went wrong. Reload the page and try again.' };
  const filters = auditFilterSchema.parse(parsed.data.filters);

  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, error: 'Your session has expired. Please sign in again.' };
  const workspace = await getWorkspace(parsed.data.tenant);
  if (!workspace) return { ok: false, error: ERRORS.forbidden };

  const { data, error } = await supabase.rpc('export_audit_events', filterArgs(workspace.tenant.id, filters));
  if (error) {
    if (error.message === 'forbidden')
      await recordAccessDenied('access.audit_export.denied', auth.user.id, workspace.tenant.id, {
        reason: 'forbidden',
      });
    return { ok: false, error: ERRORS[error.message] ?? 'The export failed. Please try again.' };
  }
  const all = (Array.isArray(data) ? data : []) as unknown as AuditEventRow[];
  const rows = all.slice(0, EXPORT_MAX_ROWS);
  const names = new Map<string, string>();
  for (const r of rows) if (r.actor_user_id && r.actor_name) names.set(r.actor_user_id, r.actor_name);

  const stamp = new Date().toISOString().slice(0, 10);
  return {
    ok: true,
    csv: toCsv(rows, names),
    filename: `activity-log-${workspace.tenant.slug}-${stamp}.csv`,
    rows: rows.length,
    truncated: all.length > EXPORT_MAX_ROWS,
  };
}
