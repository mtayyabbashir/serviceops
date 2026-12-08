import { Badge, Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { RuleFields, WorkflowForm } from '@/components/workflows/WorkflowForm';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { humanize } from '@/lib/format';

const local = (s: string) => new Date(s).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' });
const statuses = ['queued', 'awaiting_approval', 'succeeded', 'failed', 'rejected', 'cancelled'];

export default async function WorkflowsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const { tenant } = await params;
  const q = await searchParams;
  const w = await requireWorkspace(tenant, '/app/' + tenant + '/workflows');
  if (!w.permissions.has('workflow.manage')) return <PageHead title="Access denied" />;
  const db = await createSupabaseServerClient();
  const id = w.tenant.id;
  const page = /^\d{1,5}$/.test(q.page ?? '') ? Math.max(1, Number(q.page)) : 1;
  const status = statuses.includes(q.status ?? '') ? q.status! : '';
  let history = db.from('workflow_runs').select('*', { count: 'exact' }).eq('tenant_id', id);
  if (status) history = history.eq('status', status);
  const [rules, branchResult, runs, queued, approvals, failures] = await Promise.all([
    db
      .from('workflow_rules')
      .select('*')
      .eq('tenant_id', id)
      .eq('archived', false)
      .order('created_at', { ascending: false }),
    db.from('branches').select('id,name').eq('tenant_id', id).eq('status', 'active').order('name'),
    history
      .order('created_at', { ascending: false })
      .order('id')
      .range((page - 1) * 30, page * 30 - 1),
    db
      .from('workflow_runs')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', id)
      .eq('status', 'queued'),
    db
      .from('workflow_runs')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', id)
      .eq('status', 'awaiting_approval'),
    db
      .from('workflow_runs')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', id)
      .eq('status', 'failed'),
  ]);
  if ([rules, branchResult, runs, queued, approvals, failures].some((r) => r.error))
    throw new Error('Unable to load workflow automation');
  const branches = branchResult.data ?? [];
  const assigneeResults = await Promise.all(
    branches.map((b) => db.rpc('workflow_assignees', { p_tenant_id: id, p_branch_id: b.id })),
  );
  if (assigneeResults.some((r) => r.error))
    return (
      <PageHead
        title="Organization-level access required"
        subtitle="Workflow automation requires an organization-level workflow permission."
      />
    );
  const assignees = [
    ...new Map(
      assigneeResults
        .flatMap((r) => r.data ?? [])
        .map((a) => [a.user_id, { id: a.user_id, name: a.display_name }]),
    ).values(),
  ];
  const rows = runs.data ?? [];
  const url = (n: number) => '?status=' + status + '&page=' + n;
  return (
    <>
      <PageHead
        title="Workflow automation"
        subtitle="Create event-driven rules, review approvals and monitor action execution."
        actions={<WorkflowForm tenant={tenant} op="process" label="Process due runs" />}
      />
      <div className="grid four">
        <Stat label="Active rules" value={(rules.data ?? []).filter((r) => r.enabled).length} />
        <Stat label="Queued runs" value={queued.count ?? 0} />
        <Stat label="Awaiting approval" value={approvals.count ?? 0} />
        <Stat label="Failed runs" value={failures.count ?? 0} />
      </div>
      <div className="section-gap" />
      <Card
        title="Create automation rule"
        subtitle="New and edited rules are disabled until enabled. Choose a trigger, optional matching condition, recipient and action."
      >
        {branches.length && assignees.length ? (
          <WorkflowForm tenant={tenant} op="create" label="Save draft rule">
            <RuleFields branches={branches} assignees={assignees} />
          </WorkflowForm>
        ) : (
          <p>Add an active branch and eligible team members first.</p>
        )}
        <p>
          Rules capture future events only. An approval requires a different workflow manager, not the rule
          owner or recipient.
        </p>
      </Card>
      <div className="section-gap" />
      <Card
        title="Automation rules"
        subtitle="Editing or disabling a rule invalidates its pending execution snapshots."
      >
        <DataTable
          columns={['Rule', 'Trigger / condition', 'Action', 'Status', 'Controls']}
          rowCount={rules.data?.length ?? 0}
        >
          {(rules.data ?? []).map((r) => (
            <tr key={r.id}>
              <td>
                <strong>{r.name}</strong>
                <p>{branches.find((b) => b.id === r.branch_id)?.name ?? 'All branches'}</p>
              </td>
              <td>
                {humanize(r.trigger_event)}
                <p>{r.event_value ? humanize(r.event_value) : 'Any'}</p>
              </td>
              <td>
                {r.action_kind === 'create_task' ? 'Create task' : 'Internal alert'}
                <p>
                  {r.title} · Delay {r.delay_minutes} min
                </p>
                {r.requires_approval ? <Badge status="requires_approval" /> : null}
              </td>
              <td>
                <Badge status={r.enabled ? 'enabled' : 'disabled'} />
              </td>
              <td>
                <details>
                  <summary>Edit rule</summary>
                  <WorkflowForm
                    key={r.id + ':' + r.version}
                    tenant={tenant}
                    op="edit"
                    label="Save and disable"
                    fixed={{ ruleId: r.id, version: r.version }}
                  >
                    <RuleFields rule={r} branches={branches} assignees={assignees} />
                  </WorkflowForm>
                </details>
                <WorkflowForm
                  tenant={tenant}
                  op={r.enabled ? 'disable' : 'enable'}
                  label={r.enabled ? 'Disable' : 'Enable'}
                  fixed={{ ruleId: r.id, version: r.version }}
                />
                <WorkflowForm
                  tenant={tenant}
                  op="archive"
                  label="Archive"
                  fixed={{ ruleId: r.id, version: r.version }}
                />
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card
        title="Execution and approval history"
        subtitle="Successful task runs create tasks; internal alert runs appear here and may also publish to Notification Centre."
      >
        <form method="get" className="toolbar">
          <label>
            Status
            <select name="status" className="input" defaultValue={status}>
              <option value="">All statuses</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {humanize(s)}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn">
            Filter
          </button>
        </form>
        <DataTable
          columns={['Rule / trigger', 'Scheduled (PKT)', 'Status', 'Outcome', 'Actions']}
          rowCount={rows.length}
        >
          {rows.map((r) => {
            const snapshot =
              typeof r.rule_snapshot === 'object' && r.rule_snapshot && !Array.isArray(r.rule_snapshot)
                ? r.rule_snapshot
                : {};
            const currentRule = rules.data?.find((v) => v.id === r.rule_id);
            const stale = !currentRule?.enabled || currentRule.version !== r.rule_version;
            return (
              <tr key={r.id}>
                <td>
                  <strong>{currentRule?.name ?? 'Archived rule'}</strong>
                  <p>{String(snapshot.title ?? '')}</p>
                  <p>{String(snapshot.body ?? '')}</p>
                  <small>
                    {humanize(r.trigger_event)} · {humanize(r.event_value ?? '')}
                  </small>
                </td>
                <td>{local(r.scheduled_at)}</td>
                <td>
                  <Badge status={r.status} />
                  {stale && ['queued', 'awaiting_approval', 'failed'].includes(r.status) ? (
                    <p>Rule changed; cannot execute.</p>
                  ) : null}
                </td>
                <td>
                  Attempts: {r.attempts}
                  <p>{r.error_code ?? ''}</p>
                  {r.decision_note ? <p>{r.decision_note}</p> : null}
                  {r.result_id && snapshot.action === 'create_task' ? (
                    <a href={'/app/' + tenant + '/tasks?task=' + r.result_id}>View tasks</a>
                  ) : null}
                </td>
                <td>
                  {r.status === 'awaiting_approval' && !stale ? (
                    <>
                      <WorkflowForm
                        tenant={tenant}
                        op="approve"
                        label="Approve action"
                        fixed={{ runId: r.id }}
                      />
                      <WorkflowForm tenant={tenant} op="reject" label="Reject action" fixed={{ runId: r.id }}>
                        <label>
                          Reason
                          <input name="note" className="input" required minLength={3} maxLength={250} />
                        </label>
                      </WorkflowForm>
                    </>
                  ) : null}
                  {r.status === 'failed' && r.attempts < 3 && !stale ? (
                    <WorkflowForm tenant={tenant} op="retry" label="Retry action" fixed={{ runId: r.id }} />
                  ) : null}
                  {['queued', 'awaiting_approval', 'failed'].includes(r.status) ? (
                    <WorkflowForm tenant={tenant} op="cancel" label="Cancel run" fixed={{ runId: r.id }} />
                  ) : null}
                </td>
              </tr>
            );
          })}
        </DataTable>
        <p>
          Page {page} · {runs.count ?? 0} runs
        </p>
        {page > 1 ? (
          <a className="btn" href={url(page - 1)}>
            Previous
          </a>
        ) : null}
        {page * 30 < (runs.count ?? 0) ? (
          <a className="btn" href={url(page + 1)}>
            Next
          </a>
        ) : null}
      </Card>
    </>
  );
}
