import { requestTimestamp } from '@/modules/identity/request-context';
import { Badge, Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { TaskForm } from '@/components/tasks/TaskForm';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import type { Database } from '@/lib/supabase/database.types';

type Task = Database['public']['Tables']['work_tasks']['Row'];
type Person = { user_id: string; display_name: string };

const localTime = (s: string) => new Date(s).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' });
const localInput = (s: string) => new Date(new Date(s).getTime() + 5 * 3600000).toISOString().slice(0, 16);

function TaskFields({ people, task }: { people: Person[]; task?: Task }) {
  return (
    <div className="form-grid">
      <label>
        Title
        <input name="title" className="input" required maxLength={150} defaultValue={task?.title} />
      </label>
      <label>
        Description
        <textarea name="description" className="input" maxLength={2000} defaultValue={task?.description} />
      </label>
      <label>
        Assignee
        <select
          aria-label="Assignee"
          name="assigneeId"
          className="input"
          required
          defaultValue={task?.assignee_id ?? ''}
        >
          <option value="">Select assignee</option>
          {people.map((p) => (
            <option key={p.user_id} value={p.user_id}>
              {p.display_name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Priority
        <select name="priority" className="input" defaultValue={task?.priority ?? 'medium'}>
          {['low', 'medium', 'high', 'urgent'].map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </label>
      <label>
        Due date (Pakistan time)
        <input
          name="dueAt"
          className="input"
          type="datetime-local"
          required
          defaultValue={task ? localInput(task.due_at) : undefined}
        />
      </label>
      <label>
        <input type="checkbox" name="requiresApproval" defaultChecked={task?.requires_approval} /> Require
        separate manager approval
      </label>
    </div>
  );
}

function Note({ required = false }: { required?: boolean }) {
  return (
    <label>
      {required ? 'Reason' : 'Note'}
      <textarea
        name="note"
        className="input"
        required={required}
        minLength={required ? 3 : 0}
        maxLength={1000}
      />
    </label>
  );
}

export default async function TasksPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ branch?: string; status?: string; page?: string; task?: string; mine?: string }>;
}) {
  const { tenant } = await params;
  const requestTime = await requestTimestamp();

  const query = await searchParams;
  const w = await requireWorkspace(tenant, `/app/${tenant}/tasks`);
  if (!w.permissions.has('task.manage') && !w.permissions.has('task.view_own')) {
    return <PageHead title="No access" subtitle="Tasks & approvals" />;
  }
  const db = await createSupabaseServerClient();
  const id = w.tenant.id;
  const uid = w.user.id;
  const status = ['open', 'in_progress', 'pending_approval', 'completed', 'cancelled'].includes(
    query.status ?? '',
  )
    ? query.status!
    : 'all';
  const page = /^\d{1,5}$/.test(query.page ?? '') ? Math.max(1, Number(query.page)) : 1;
  const mine = query.mine === '1';
  const [branches, manage, summary] = await Promise.all([
    db.from('branches').select('id,name').eq('tenant_id', id).eq('status', 'active').order('name'),
    db.rpc('my_branch_scope', { p_tenant_id: id, p_permission: 'task.manage' }),
    db.rpc('task_summary', { p_tenant_id: id }),
  ]);
  if (branches.error || manage.error || summary.error) throw new Error('Could not load task workspace');
  const managerBranches = (branches.data ?? []).filter(
    (b) => manage.data?.[0]?.branch_ids.includes(b.id) || manage.data?.[0]?.organization_wide,
  );
  const branch = managerBranches.find((b) => b.id === query.branch) ?? managerBranches[0];
  let list = db.from('work_tasks').select('*', { count: 'exact' }).eq('tenant_id', id);
  if (status !== 'all') list = list.eq('status', status);
  if (mine) list = list.eq('assignee_id', uid);
  if (query.branch && (branches.data ?? []).some((b) => b.id === query.branch))
    list = list.eq('branch_id', query.branch);
  const [tasks, assignees] = await Promise.all([
    list
      .order('due_at')
      .order('id')
      .range((page - 1) * 50, page * 50 - 1),
    branch ? db.rpc('task_assignees', { p_tenant_id: id, p_branch_id: branch.id }) : null,
  ]);
  if (tasks.error || assignees?.error) throw new Error('Could not load tasks');
  const rows = tasks.data ?? [];
  const selected = rows.find((t) => t.id === query.task);
  const manager = !!selected && managerBranches.some((b) => b.id === selected.branch_id);
  const fixed: Record<string, string | number> = selected
    ? { taskId: selected.id, version: selected.version }
    : {};
  const [history, editPeople] = selected
    ? await Promise.all([
        db
          .from('work_task_events')
          .select('*', { count: 'exact' })
          .eq('tenant_id', id)
          .eq('task_id', selected.id)
          .order('created_at', { ascending: false })
          .limit(100),
        manager ? db.rpc('task_assignees', { p_tenant_id: id, p_branch_id: selected.branch_id }) : null,
      ])
    : [null, null];
  if (history?.error || editPeople?.error) throw new Error('Could not load task details');
  const names = new Map((assignees?.data ?? []).map((p) => [p.user_id, p.display_name]));
  const totals = summary.data?.[0];
  const url = (p: number, task?: string) =>
    `?page=${p}&status=${status}&mine=${mine ? '1' : '0'}&branch=${query.branch && (branches.data ?? []).some((b) => b.id === query.branch) ? query.branch : ''}${task ? '&task=' + task : ''}`;
  return (
    <>
      <PageHead title="Tasks & approvals" subtitle="Assign work, track deadlines and review completion." />
      <div className="grid four">
        <Stat label="Open tasks" value={totals?.open_tasks ?? 0} />
        <Stat label="Overdue" value={totals?.overdue ?? 0} />
        <Stat label="Pending approval" value={totals?.pending_approval ?? 0} />
        <Stat label="Completed" value={totals?.completed ?? 0} />
      </div>
      <div className="section-gap" />
      {branch ? (
        <Card title="Assign task">
          <form method="get" className="toolbar">
            <label>
              Branch
              <select name="branch" className="input" defaultValue={branch.id}>
                {managerBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="btn">
              Select branch
            </button>
          </form>
          {(assignees?.data ?? []).length ? (
            <TaskForm
              key={branch.id}
              tenant={tenant}
              op="create"
              label="Assign task"
              fixed={{ branchId: branch.id }}
            >
              <TaskFields people={assignees?.data ?? []} />
            </TaskForm>
          ) : (
            <p>No eligible team members in this branch.</p>
          )}
        </Card>
      ) : null}
      <div className="section-gap" />
      <Card title="Task queue" subtitle="Only tasks within your authorized scope are shown.">
        <form method="get" className="toolbar">
          <label>
            Status
            <select name="status" className="input" defaultValue={status}>
              {['all', 'open', 'in_progress', 'pending_approval', 'completed', 'cancelled'].map((s) => (
                <option key={s} value={s}>
                  {s.replaceAll('_', ' ')}
                </option>
              ))}
            </select>
          </label>
          <label>
            Branch
            <select name="branch" className="input" defaultValue={query.branch ?? ''}>
              <option value="">All visible</option>
              {(branches.data ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input type="checkbox" name="mine" value="1" defaultChecked={mine} /> My tasks only
          </label>
          <button type="submit" className="btn">
            Filter
          </button>
        </form>
        <DataTable
          columns={['Task', 'Branch', 'Assignee', 'Priority', 'Due', 'Status', 'Approval']}
          rowCount={rows.length}
        >
          {rows.map((t) => (
            <tr key={t.id}>
              <td>
                <a href={url(page, t.id)}>{t.title}</a>
              </td>
              <td>{branches.data?.find((b) => b.id === t.branch_id)?.name ?? 'Branch'}</td>
              <td>{t.assignee_id === uid ? 'Me' : (names.get(t.assignee_id) ?? 'Team member')}</td>
              <td>
                <Badge status={t.priority} />
              </td>
              <td>{localTime(t.due_at)}</td>
              <td>
                <Badge status={t.status} />
                {!['completed', 'cancelled'].includes(t.status) &&
                new Date(t.due_at).getTime() < requestTime ? (
                  <Badge status="overdue" />
                ) : null}
              </td>
              <td>{t.requires_approval ? 'Required' : 'Not required'}</td>
            </tr>
          ))}
        </DataTable>
        <p>
          Page {page} · {tasks.count ?? 0} tasks
        </p>
        {page > 1 ? (
          <a className="btn" href={url(page - 1)}>
            Previous
          </a>
        ) : null}
        {page * 50 < (tasks.count ?? 0) ? (
          <a className="btn" href={url(page + 1)}>
            Next
          </a>
        ) : null}
      </Card>
      {selected ? (
        <>
          <div className="section-gap" />
          <Card title={selected.title} subtitle={selected.status.replaceAll('_', ' ')}>
            <p>{selected.description || 'No description'}</p>
            <p>Due: {localTime(selected.due_at)}</p>
            {manager && ['open', 'in_progress'].includes(selected.status) ? (
              <TaskForm
                key={selected.id + ':' + selected.version}
                tenant={tenant}
                op="edit"
                label="Save assignment"
                fixed={fixed}
              >
                <TaskFields task={selected} people={editPeople?.data ?? []} />
              </TaskForm>
            ) : null}
            {selected.assignee_id === uid && selected.status === 'open' ? (
              <TaskForm tenant={tenant} op="start" label="Start task" fixed={fixed} />
            ) : null}
            {selected.assignee_id === uid && ['open', 'in_progress'].includes(selected.status) ? (
              <TaskForm
                tenant={tenant}
                op="submit"
                label={selected.requires_approval ? 'Submit for approval' : 'Complete task'}
                fixed={fixed}
              >
                <Note />
              </TaskForm>
            ) : null}
            {manager &&
            selected.status === 'pending_approval' &&
            selected.submitted_by !== uid &&
            selected.assignee_id !== uid ? (
              <>
                <TaskForm tenant={tenant} op="approve" label="Approve completion" fixed={fixed}>
                  <Note />
                </TaskForm>
                <TaskForm tenant={tenant} op="reject" label="Reject completion" fixed={fixed}>
                  <Note required />
                </TaskForm>
              </>
            ) : null}
            {manager && ['open', 'in_progress', 'pending_approval'].includes(selected.status) ? (
              <TaskForm tenant={tenant} op="cancel" label="Cancel task" fixed={fixed}>
                <Note required />
              </TaskForm>
            ) : null}
            {manager && ['completed', 'cancelled'].includes(selected.status) ? (
              <TaskForm tenant={tenant} op="reopen" label="Reopen task" fixed={fixed}>
                <Note required />
              </TaskForm>
            ) : null}
            <TaskForm tenant={tenant} op="comment" label="Add comment" fixed={{ taskId: selected.id }}>
              <label>
                Comment
                <textarea name="note" className="input" required maxLength={1000} />
              </label>
            </TaskForm>
            <h3>Activity and approval history</h3>
            <p>Latest 100 of {history?.count ?? 0} events</p>
            <DataTable columns={['Action', 'By', 'Note', 'Date']} rowCount={history?.data?.length ?? 0}>
              {(history?.data ?? []).map((e) => (
                <tr key={e.id}>
                  <td>{e.action}</td>
                  <td>{e.actor_id === uid ? 'Me' : (names.get(e.actor_id) ?? 'Team member')}</td>
                  <td>{e.note || '—'}</td>
                  <td>{localTime(e.created_at)}</td>
                </tr>
              ))}
            </DataTable>
          </Card>
        </>
      ) : null}
    </>
  );
}
