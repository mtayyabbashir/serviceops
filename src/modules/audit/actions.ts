'use server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { recordAccessDenied } from '@/modules/access/audit';
import { consumeAttempt } from '@/modules/identity/security-events';
import { getWorkspace } from '@/modules/tenancy/context';
import { toCsv, type AuditEventRow } from './present';
import { customerActorNames, filterArgs } from './repository';
import { auditFilterSchema, EXPORT_MAX_ROWS, exportInputSchema } from './schema';

export interface ExportResult {
  ok: boolean;
  error?: string;
  csv?: string;
  filename?: string;
  rows?: number;
  truncated?: boolean;
}

/**
 * Review M2: every attempt (allowed or refused) is counted BEFORE the database call, because a refusal
 * rolls back the database's own counter. The database still allows at most 10 exports per hour.
 */
const EXPORT_ATTEMPTS_PER_HOUR = 20;
/** At most this many refusal audit entries per person per hour (no audit-log flooding). */
const DENIAL_RECORDS_PER_HOUR = 5;

async function recordRefusal(userId: string, tenantId: string, reason: 'forbidden' | 'rate_limited') {
  try {
    if (!(await consumeAttempt(`audit:export:denial-log:${userId}`, DENIAL_RECORDS_PER_HOUR, 3600))) return;
  } catch {
    return;
  }
  await recordAccessDenied('access.audit_export.denied', userId, tenantId, { reason });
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

  let allowed: boolean;
  try {
    allowed = await consumeAttempt(`audit:export:attempt:${auth.user.id}`, EXPORT_ATTEMPTS_PER_HOUR, 3600);
  } catch {
    return { ok: false, error: 'Exports are temporarily unavailable. Please try again shortly.' };
  }
  if (!allowed) {
    await recordRefusal(auth.user.id, workspace.tenant.id, 'rate_limited');
    return { ok: false, error: ERRORS.rate_limited };
  }

  const { data, error } = await supabase.rpc('export_audit_events', filterArgs(workspace.tenant.id, filters));
  if (error) {
    if (error.message === 'forbidden' || error.message === 'rate_limited')
      await recordRefusal(auth.user.id, workspace.tenant.id, error.message);
    return { ok: false, error: ERRORS[error.message] ?? 'The export failed. Please try again.' };
  }
  const all = (Array.isArray(data) ? data : []) as unknown as AuditEventRow[];
  const rows = all.slice(0, EXPORT_MAX_ROWS);
  const names = new Map<string, string>();
  for (const r of rows) if (r.actor_user_id && r.actor_name) names.set(r.actor_user_id, r.actor_name);
  const unknown = rows
    .map((r) => r.actor_user_id)
    .filter((id): id is string => Boolean(id) && !names.has(id!));
  try {
    for (const [id, name] of await customerActorNames(supabase, workspace.tenant.id, unknown))
      names.set(id, name);
  } catch {
    // Names are a convenience; the export still lists the actions.
  }

  const stamp = new Date().toISOString().slice(0, 10);
  return {
    ok: true,
    csv: toCsv(rows, names),
    filename: `activity-log-${workspace.tenant.slug}-${stamp}.csv`,
    rows: rows.length,
    truncated: all.length > EXPORT_MAX_ROWS,
  };
}
