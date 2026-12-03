import { requireWorkspace } from '@/modules/tenancy/context';
import { reportFilters } from '@/modules/analytics/schema';
import { loadReport } from '@/modules/analytics/repository';
import { reportCsv } from '@/modules/analytics/service';

export async function GET(request: Request, context: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await context.params;
  const w = await requireWorkspace(tenant, `/app/${tenant}/analytics`);
  if (!w.permissions.has('analytics.view')) return new Response('Forbidden', { status: 403 });
  const search = new URL(request.url).searchParams;
  const parsed = reportFilters.safeParse({
    from: search.get('from'),
    to: search.get('to'),
    branch: search.get('branch') ?? '',
  });
  if (!parsed.success) return new Response('Invalid date range', { status: 400 });
  try {
    const report = await loadReport(w.tenant.id, parsed.data);
    if (!report.complete)
      return new Response('Report too large. Narrow the date range or branch.', { status: 413 });
    return new Response('\uFEFF' + reportCsv(report.rows), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="analytics-${parsed.data.from}-${parsed.data.to}.csv"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new Response('Report unavailable', { status: 403 });
  }
}
