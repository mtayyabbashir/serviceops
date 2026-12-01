import { Badge, Card, DataTable, PageHead } from '@/components/ui/primitives';
import { ScheduleForm } from '@/components/analytics/ScheduleForm';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export default async function ReportSchedulesPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  const w = await requireWorkspace(tenant, `/app/${tenant}/analytics/schedules`);
  if (!w.permissions.has('analytics.view'))
    return <PageHead title="No access" subtitle="Scheduled reports" />;
  const db = await createSupabaseServerClient();
  const [scope, branches, schedules, history] = await Promise.all([
    db.rpc('my_branch_scope', { p_tenant_id: w.tenant.id, p_permission: 'analytics.view' }),
    db.from('branches').select('id,name').eq('tenant_id', w.tenant.id).order('name'),
    db
      .from('report_schedules')
      .select('*')
      .eq('tenant_id', w.tenant.id)
      .eq('owner_id', w.user.id)
      .order('created_at', { ascending: false }),
    db
      .from('report_schedule_runs')
      .select('*')
      .eq('tenant_id', w.tenant.id)
      .order('scheduled_for', { ascending: false })
      .limit(100),
  ]);
  if ([scope, branches, schedules, history].some((r) => r.error)) throw new Error('Could not load schedules');
  const visible = (branches.data ?? []).filter((b) => scope.data?.[0]?.branch_ids.includes(b.id));
  const rows = schedules.data ?? [];
  return (
    <>
      <PageHead
        title="Scheduled reports"
        subtitle="Choose when ServiceOps emails your secure report link."
        actions={
          <a className="btn" href={`/app/${tenant}/analytics`}>
            Back to analytics
          </a>
        }
      />
      <Card title="New email schedule">
        <p>
          Recipient: <strong>{w.user.email}</strong> (your verified account email). Reports require sign-in.
          The report date filter uses Pakistan time, while delivery uses your chosen timezone.
        </p>
        <p>
          Delivery occurs on the next configured email-worker run after your chosen time; provider retries may
          delay delivery.
        </p>
        {visible.length ? (
          <ScheduleForm tenant={tenant} branches={visible} />
        ) : (
          <p>No authorized reporting branches.</p>
        )}
      </Card>
      <div className="section-gap" />
      <Card title="My schedules">
        <DataTable
          columns={['Branch', 'Frequency', 'Local time', 'Next scheduled run', 'Status', 'Actions']}
          rowCount={rows.length}
        >
          {rows.map((s) => (
            <tr key={s.id}>
              <td>
                {s.branch_id
                  ? (visible.find((b) => b.id === s.branch_id)?.name ?? 'Unavailable branch')
                  : 'All authorized'}
              </td>
              <td>
                {s.frequency}
                {s.day_of_week
                  ? ' · weekday ' + s.day_of_week
                  : s.day_of_month
                    ? ' · day ' + s.day_of_month
                    : ''}
              </td>
              <td>
                {s.local_time.slice(0, 5)} · {s.time_zone}
              </td>
              <td>
                {s.active ? new Date(s.next_run_at).toLocaleString('en-GB', { timeZone: s.time_zone }) : '—'}
              </td>
              <td>
                <Badge status={s.active ? 'active' : 'paused'} />
              </td>
              <td>
                <details>
                  <summary>Manage</summary>
                  <ScheduleForm
                    key={s.id + ':' + s.version + ':edit'}
                    tenant={tenant}
                    branches={visible}
                    schedule={s}
                    op="edit"
                  />
                  <ScheduleForm
                    key={s.id + ':' + s.version + ':toggle'}
                    tenant={tenant}
                    branches={visible}
                    schedule={s}
                    op={s.active ? 'pause' : 'resume'}
                  />
                </details>
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card
        title="Dispatch history"
        subtitle="Latest 100 runs. Queued does not mean delivered; delivery is handled by the email outbox."
      >
        <DataTable
          columns={['Scheduled (UTC)', 'Report period', 'Queue outcome']}
          rowCount={history.data?.length ?? 0}
        >
          {(history.data ?? []).map((r) => (
            <tr key={r.id}>
              <td>{new Date(r.scheduled_for).toISOString()}</td>
              <td>
                {r.period_from} – {r.period_to}
              </td>
              <td>
                <Badge status={r.outcome} />
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
    </>
  );
}
