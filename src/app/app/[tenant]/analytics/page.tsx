import { Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { AnalyticsCharts } from '@/components/analytics/AnalyticsCharts';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { reportFilters } from '@/modules/analytics/schema';
import { loadReport } from '@/modules/analytics/repository';
import { coverage, groupLabel, reportValue, type ReportRow } from '@/modules/analytics/service';
import { humanize } from '@/lib/format';
import { isModuleEnabled } from '@/modules/access/modules';

const day = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
const money = (paisa: number) =>
  new Intl.NumberFormat('en-PK', {
    style: 'currency',
    currency: 'PKR',
  }).format(paisa / 100);

function MetricTable({ rows }: { rows: ReportRow[] }) {
  return (
    <DataTable columns={['Group', 'Metric', 'Value']} rowCount={rows.length}>
      {rows.map((r, i) => (
        <tr key={r.section + ':' + r.group_name + ':' + r.metric + ':' + i}>
          <td>{groupLabel(r, rows)}</td>
          <td>{humanize(r.metric)}</td>
          <td>{reportValue(r)}</td>
        </tr>
      ))}
    </DataTable>
  );
}

export default async function AnalyticsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ from?: string; to?: string; branch?: string }>;
}) {
  const { tenant } = await params;
  const q = await searchParams;
  const w = await requireWorkspace(tenant, `/app/${tenant}/analytics`);
  if (!w.permissions.has('analytics.view'))
    return <PageHead title="No access" subtitle="Reports & analytics" />;
  const db = await createSupabaseServerClient();
  const [scope, branches] = await Promise.all([
    db.rpc('my_branch_scope', { p_tenant_id: w.tenant.id, p_permission: 'analytics.view' }),
    db.from('branches').select('id,name').eq('tenant_id', w.tenant.id).order('name'),
  ]);
  if (scope.error || branches.error) throw new Error('Could not load reporting scope');
  const visible = (branches.data ?? []).filter((b) => scope.data?.[0]?.branch_ids.includes(b.id));
  const now = new Date();
  const today = day(now);
  const defaultFrom = today.slice(0, 8) + '01';
  const parsed = reportFilters.safeParse({
    from: q.from ?? defaultFrom,
    to: q.to ?? today,
    branch: q.branch ?? '',
  });
  const filters = parsed.success ? parsed.data : null;
  const allowed =
    !!filters && visible.length > 0 && (!filters.branch || visible.some((b) => b.id === filters.branch));
  let report: Awaited<ReturnType<typeof loadReport>> | null = null;
  if (allowed && filters) {
    try {
      report = await loadReport(w.tenant.id, filters);
    } catch {
      report = null;
    }
  }
  const rows = report?.rows ?? [];
  const n = (section: string, group: string, metric: string) =>
    Number(
      rows.find((r) => r.section === section && r.group_name === group && r.metric === metric)?.value ?? 0,
    );
  const gross =
    n('finance', 'Appointment payments', 'gross collections') +
    n('finance', 'Package payments', 'gross collections');
  const refunds =
    n('finance', 'Appointment payments', 'refunds') + n('finance', 'Package payments', 'refunds');
  const completeFinance =
    coverage(rows, 'finance') > 0 &&
    rows.some(
      (r) => r.section === 'finance' && r.group_name === 'Appointment payments' && r.metric === 'refunds',
    ) &&
    coverage(rows, 'finance') === coverage(rows, 'package finance');
  const sections = [
    ['appointments', 'Appointments', 'appointments'],
    ['daily appointments', 'Daily appointment trend', 'appointments'],
    ['branch performance', 'Branch performance', 'appointments'],
    ['services', 'Service performance', 'appointments'],
    ['finance', 'Financial collections and outstanding balances', 'finance'],
    ['payment methods', 'Payment methods — appointment collections', 'finance'],
    ['daily collections', 'Daily appointment collections and refunds', 'finance'],
    ['cash reconciliation', 'Cash reconciliation', 'finance'],
    ['workforce', 'Provider performance', 'workforce'],
    ['customers', 'Customer activity', 'customers'],
    ['inventory', 'Inventory and procurement', 'inventory'],
    ['packages', 'Packages and memberships', 'packages'],
    ['crm', 'CRM and sales pipeline', 'crm'],
    ['crm sources', 'Lead acquisition sources', 'crm'],
    ['tasks', 'Tasks and approvals', 'tasks'],
  ] as const;
  // Sections of modules switched off for this deployment (D-15) are not shown.
  const offDomains = (['inventory', 'crm', 'tasks'] as const).filter((m) => !isModuleEnabled(m));
  const visibleSections = sections.filter(
    ([, , domain]) => !(offDomains as readonly string[]).includes(domain),
  );
  return (
    <>
      <PageHead
        title="Reports & analytics"
        subtitle="Branch-scoped reporting in Pakistan time, with live financial and operational aggregates."
        actions={
          <a className="btn" href={`/app/${tenant}/analytics/schedules`}>
            Scheduled reports
          </a>
        }
      />
      <Card
        title="Report filters"
        subtitle="Choose an inclusive period up to 366 days. Snapshot metrics reflect current state, not historical balances."
      >
        <form method="get" className="toolbar">
          <label>
            From
            <input
              type="date"
              className="input"
              name="from"
              required
              defaultValue={filters?.from ?? defaultFrom}
            />
          </label>
          <label>
            To
            <input type="date" className="input" name="to" required defaultValue={filters?.to ?? today} />
          </label>
          <label>
            Branch
            <select className="input" name="branch" defaultValue={filters?.branch ?? ''}>
              <option value="">All authorized branches</option>
              {visible.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <button className="btn primary" type="submit">
            Apply filters
          </button>
          {filters && report?.complete ? (
            <a
              className="btn"
              href={`/app/${tenant}/analytics/export?from=${filters.from}&to=${filters.to}&branch=${filters.branch}`}
            >
              Export CSV
            </a>
          ) : null}
        </form>
        {!parsed.success ? (
          <p role="alert">Invalid date range. Choose valid dates no more than 366 days apart.</p>
        ) : null}
        {!allowed && parsed.success ? <p role="alert">No reporting access for the selected branch.</p> : null}
        {allowed && !report ? (
          <p role="alert">Report could not be loaded. Retry or select a shorter period.</p>
        ) : null}
      </Card>
      {report?.complete ? (
        <>
          <div className="section-gap" />
          <div className="grid four">
            <Stat
              label="Appointments"
              value={coverage(rows, 'appointments') ? n('appointments', 'All selected', 'scheduled') : '—'}
            />
            <Stat
              label="Recorded gross collections"
              value={coverage(rows, 'finance') ? money(gross) : '—'}
              detail={completeFinance ? 'Appointments and packages' : 'Available sources only'}
            />
            <Stat
              label="Net collections"
              value={completeFinance ? money(gross - refunds) : '—'}
              detail={completeFinance ? 'Gross less recorded refunds' : 'Incomplete financial coverage'}
            />
            <Stat
              label="Outstanding invoices"
              value={
                coverage(rows, 'finance')
                  ? money(n('finance', 'Current snapshot', 'outstanding invoices'))
                  : '—'
              }
              detail="Current balance"
            />
          </div>
          <div className="section-gap" />
          {filters ? <AnalyticsCharts rows={rows} from={filters.from} to={filters.to} /> : null}
          <div className="section-gap" />
          <Card
            title="Reporting coverage"
            subtitle="Each report uses both analytics access and its domain permissions. Unavailable sections are not treated as zero."
          >
            <MetricTable rows={rows.filter((r) => r.section === 'coverage')} />
            <p>
              Unassigned CRM leads are excluded from branch-scoped reporting. Collections are cash-flow
              measures, not accrual revenue or profit.
            </p>
          </Card>
          {visibleSections.map(([key, title, domain]) => {
            const items = rows.filter((r) => r.section === key);
            return (
              <div key={key}>
                <div className="section-gap" />
                <Card title={title}>
                  {coverage(rows, domain) === 0 ? (
                    <p>Unavailable: module or permission not present.</p>
                  ) : items.length ? (
                    <MetricTable rows={items} />
                  ) : (
                    <p>No report rows available for this section and period.</p>
                  )}
                </Card>
              </div>
            );
          })}
        </>
      ) : report ? (
        <Card title="Report exceeds display limit">
          <p>Narrow the date range or choose one branch. No incomplete totals or CSV are displayed.</p>
        </Card>
      ) : null}
    </>
  );
}
