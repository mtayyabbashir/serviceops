import 'server-only';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import type { ReportFilters } from './schema';

export async function loadReport(tenantId: string, filters: ReportFilters) {
  const db = await createSupabaseServerClient();
  // Count and rows come from one request. Never export a silently truncated result.
  const result = await db
    .rpc(
      'analytics_report',
      {
        p_tenant_id: tenantId,
        p_from: filters.from,
        p_to: filters.to,
        ...(filters.branch ? { p_branch_id: filters.branch } : {}),
      },
      { count: 'exact' },
    )
    .range(0, 999);
  if (result.error) throw new Error('Report unavailable: verify your date range and branch access.');
  const rows = result.data ?? [];
  return { rows, complete: result.count !== null && result.count === rows.length, total: result.count };
}
