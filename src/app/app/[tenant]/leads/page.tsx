import { requestTimestamp } from '@/modules/identity/request-context';
import { Badge, Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { CrmForm } from '@/components/crm/CrmForm';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { leadSources } from '@/modules/crm/schema';
import type { Database } from '@/lib/supabase/database.types';
import { humanize } from '@/lib/format';

type Lead = Database['public']['Tables']['crm_leads']['Row'];
type Stage = Database['public']['Tables']['crm_stages']['Row'];
type Choice = { id: string; name: string };
const money = (paisa: number) =>
  new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR' }).format(paisa / 100);
const date = (value: string) => new Date(value).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' });

function LeadFields({
  lead,
  stages,
  branches,
  people,
}: {
  lead?: Lead;
  stages: Stage[];
  branches: Choice[];
  people: Choice[];
}) {
  return (
    <div className="form-grid">
      <label>
        Name
        <input name="name" className="input" maxLength={120} required defaultValue={lead?.name} />
      </label>
      <label>
        Phone
        <input name="phone" className="input" type="tel" maxLength={30} defaultValue={lead?.phone ?? ''} />
      </label>
      <label>
        Email
        <input name="email" className="input" type="email" maxLength={254} defaultValue={lead?.email ?? ''} />
      </label>
      <label>
        Source
        <select name="source" className="input" defaultValue={lead?.source ?? 'website'}>
          {leadSources.map((s) => (
            <option key={s} value={s}>
              {s.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
      </label>
      <label>
        Stage
        <select aria-label="Stage" name="stageId" className="input" defaultValue={lead?.stage_id ?? ''}>
          <option value="">First stage</option>
          {stages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Preferred branch
        <select name="branchId" className="input" defaultValue={lead?.branch_id ?? ''}>
          <option value="">Not selected</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Assigned to
        <select name="assigneeId" className="input" defaultValue={lead?.assignee_id ?? ''}>
          <option value="">Unassigned</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Estimated value (PKR)
        <input
          name="value"
          className="input"
          type="number"
          min="0"
          max="1000000000"
          step="0.01"
          required
          defaultValue={lead ? (lead.value_paisa / 100).toFixed(2) : '0'}
        />
      </label>
      <label>
        Probability (%)
        <input
          name="probability"
          className="input"
          type="number"
          min="0"
          max="100"
          step="1"
          required
          defaultValue={lead?.probability ?? 0}
        />
      </label>
    </div>
  );
}

export default async function LeadsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ status?: string; page?: string; lead?: string }>;
}) {
  const { tenant } = await params;
  const requestTime = await requestTimestamp();

  const query = await searchParams;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/leads`);
  if (!workspace.permissions.has('lead.manage'))
    return <PageHead title="No access" subtitle="Sales pipeline" />;
  const db = await createSupabaseServerClient();
  const id = workspace.tenant.id;
  const status = ['open', 'won', 'lost', 'archived'].includes(query.status ?? '') ? query.status! : 'open';
  const page = /^\d{1,5}$/.test(query.page ?? '') ? Math.max(1, Number(query.page)) : 1;
  const [stages, leads, branches, people, summary, performance, followups, orgScope] = await Promise.all([
    db.from('crm_stages').select('*').eq('tenant_id', id).order('position').order('id'),
    db
      .from('crm_leads')
      .select('*', { count: 'exact' })
      .eq('tenant_id', id)
      .eq('status', status)
      .order('created_at', { ascending: false })
      .order('id')
      .range((page - 1) * 30, page * 30 - 1),
    db.from('branches').select('id,name').eq('tenant_id', id).eq('status', 'active').order('name'),
    db.rpc('crm_assignees', { p_tenant_id: id }),
    db.rpc('crm_summary', { p_tenant_id: id }),
    db.rpc('crm_performance', { p_tenant_id: id }),
    db
      .from('crm_followups')
      .select('*', { count: 'exact' })
      .eq('tenant_id', id)
      .eq('status', 'pending')
      .order('due_at')
      .limit(100),
    db.rpc('my_branch_scope', { p_tenant_id: id, p_permission: 'lead.manage' }),
  ]);
  if ([stages, leads, branches, people, summary, performance, followups, orgScope].some((r) => r.error))
    throw new Error('Could not load CRM records');
  const active = (stages.data ?? []).filter((s) => s.active);
  const members = (people.data ?? []).map((p) => ({ id: p.user_id, name: p.display_name }));
  const names = new Map(members.map((p) => [p.id, p.name]));
  const totals = summary.data?.[0];
  const rows = leads.data ?? [];
  const chosen = rows.find((l) => l.id === query.lead);
  const canConfigure = orgScope.data?.[0]?.organization_wide === true;
  const [activities, leadFollowups, customers, services, staff] = chosen
    ? await Promise.all([
        db
          .from('crm_activities')
          .select('*', { count: 'exact' })
          .eq('tenant_id', id)
          .eq('lead_id', chosen.id)
          .order('created_at', { ascending: false })
          .limit(100),
        db
          .from('crm_followups')
          .select('*', { count: 'exact' })
          .eq('tenant_id', id)
          .eq('lead_id', chosen.id)
          .order('due_at')
          .limit(100),
        chosen.phone && workspace.permissions.has('customer.view')
          ? db
              .from('customers')
              .select('id,full_name')
              .eq('tenant_id', id)
              .eq('status', 'active')
              .eq('phone_e164', chosen.phone)
              .limit(100)
          : null,
        db.from('services').select('id,name').eq('tenant_id', id).eq('status', 'active').order('name'),
        db
          .from('staff_profiles')
          .select('id,display_name')
          .eq('tenant_id', id)
          .eq('status', 'active')
          .eq('bookable', true)
          .order('display_name'),
      ])
    : [null, null, null, null, null];
  if ([activities, leadFollowups, customers, services, staff].some((r) => r?.error))
    throw new Error('Could not load lead detail');
  const url = (p: number, lead?: string) => `?status=${status}&page=${p}${lead ? '&lead=' + lead : ''}`;
  const fixed: Record<string, string | number> = chosen ? { leadId: chosen.id, version: chosen.version } : {};
  return (
    <>
      <PageHead
        title="CRM & sales pipeline"
        subtitle="Manage enquiries, sales opportunities, follow-ups and conversion."
      />
      <div className="grid four">
        <Stat label="Open leads" value={totals?.open_leads ?? 0} />
        <Stat
          label="Pipeline value"
          value={money(totals?.pipeline_paisa ?? 0)}
          detail="Estimated value, not collections"
        />
        <Stat label="Weighted pipeline" value={money(totals?.weighted_paisa ?? 0)} />
        <Stat label="Due follow-ups" value={totals?.due_followups ?? 0} />
      </div>
      <div className="section-gap" />
      <Card title="Create lead">
        <CrmForm tenant={tenant} op="create" label="Add lead">
          <LeadFields stages={active} branches={branches.data ?? []} people={members} />
        </CrmForm>
      </Card>
      <div className="section-gap" />
      <Card title="Pipeline stages">
        {!active.length ? (
          <CrmForm tenant={tenant} op="initialize" label="Initialize default stages" />
        ) : null}
        {canConfigure ? (
          <CrmForm tenant={tenant} op="stage_create" label="Add stage">
            <label>
              Name
              <input name="name" className="input" required maxLength={60} />
            </label>
            <label>
              Order in pipeline
              <input
                name="position"
                className="input"
                type="number"
                min="1"
                max="1000"
                required
                defaultValue="50"
              />
            </label>
          </CrmForm>
        ) : null}
        <form method="get" className="toolbar">
          <label>
            Status
            <select name="status" className="input" defaultValue={status}>
              {['open', 'won', 'lost', 'archived'].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <button className="btn" type="submit">
            Filter
          </button>
        </form>
        {status === 'open' ? (
          <div style={{ display: 'flex', gap: 12, overflowX: 'auto', paddingBottom: 12 }}>
            {active.map((s) => (
              <section key={s.id} className="card" style={{ minWidth: 240, flex: '1 0 240px' }}>
                <div className="card-head">
                  <h3>{s.name}</h3>
                </div>
                <div className="card-content">
                  {canConfigure ? (
                    <details>
                      <summary>Configure</summary>
                      <CrmForm tenant={tenant} op="stage_edit" label="Save stage" fixed={{ stageId: s.id }}>
                        <label>
                          Name
                          <input
                            name="name"
                            className="input"
                            defaultValue={s.name}
                            maxLength={60}
                            required
                          />
                        </label>
                        <label>
                          Order in pipeline
                          <input
                            name="position"
                            className="input"
                            type="number"
                            min="1"
                            max="1000"
                            defaultValue={s.position}
                            required
                          />
                        </label>
                      </CrmForm>
                      <CrmForm
                        tenant={tenant}
                        op="stage_archive"
                        label="Archive stage"
                        fixed={{ stageId: s.id }}
                      />
                    </details>
                  ) : null}
                  {rows
                    .filter((l) => l.stage_id === s.id)
                    .map((l) => (
                      <article key={l.id} className="card" style={{ padding: 12, marginTop: 12 }}>
                        <a href={url(page, l.id)}>
                          <strong>{l.name}</strong>
                        </a>
                        <p>
                          {money(l.value_paisa)} · {l.probability}%
                        </p>
                        <small>{names.get(l.assignee_id ?? '') ?? 'Unassigned'}</small>
                        <CrmForm
                          key={l.id + ':' + l.version}
                          tenant={tenant}
                          op="move"
                          label="Move"
                          fixed={{ leadId: l.id, version: l.version }}
                        >
                          <label>
                            Stage
                            <select
                              aria-label="Stage"
                              name="stageId"
                              className="input"
                              defaultValue={l.stage_id}
                            >
                              {active.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        </CrmForm>
                      </article>
                    ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <DataTable
            columns={['Lead', 'Status', 'Value', 'Assigned to', 'Lost reason']}
            rowCount={rows.length}
          >
            {rows.map((l) => (
              <tr key={l.id}>
                <td>
                  <a href={url(page, l.id)}>{l.name}</a>
                </td>
                <td>
                  <Badge status={l.status} />
                </td>
                <td>{money(l.value_paisa)}</td>
                <td>{names.get(l.assignee_id ?? '') ?? 'Unassigned'}</td>
                <td>{l.lost_reason ?? '—'}</td>
              </tr>
            ))}
          </DataTable>
        )}
        <p>
          Page {page} · {leads.count ?? 0} leads · 30 per page
        </p>
        {page > 1 ? (
          <a className="btn" href={url(page - 1)}>
            Previous
          </a>
        ) : null}
        {page * 30 < (leads.count ?? 0) ? (
          <a className="btn" href={url(page + 1)}>
            Next
          </a>
        ) : null}
      </Card>
      {chosen ? (
        <>
          <div className="section-gap" />
          <Card
            title={chosen.name}
            subtitle={`${chosen.status} · ${chosen.phone ?? 'No phone'} · ${chosen.email ?? 'No email'}`}
          >
            {chosen.status === 'open' ? (
              <>
                <CrmForm
                  key={chosen.id + ':' + chosen.version}
                  tenant={tenant}
                  op="edit"
                  label="Save lead"
                  fixed={fixed}
                >
                  <LeadFields lead={chosen} stages={active} branches={branches.data ?? []} people={members} />
                </CrmForm>
                {workspace.permissions.has('customer.create') ? (
                  <CrmForm tenant={tenant} op="convert" label="Convert to customer" fixed={fixed}>
                    <label>
                      Customer
                      <select className="input" name="customerId">
                        <option value="">Create new customer</option>
                        {(customers?.data ?? []).map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.full_name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </CrmForm>
                ) : null}
                <CrmForm tenant={tenant} op="lose" label="Mark lost" fixed={fixed}>
                  <label>
                    Reason
                    <input className="input" name="reason" minLength={3} maxLength={250} required />
                  </label>
                </CrmForm>
              </>
            ) : null}
            {['open', 'lost'].includes(chosen.status) ? (
              <CrmForm tenant={tenant} op="archive" label="Archive" fixed={fixed} />
            ) : null}
            {['lost', 'archived'].includes(chosen.status) ? (
              <CrmForm tenant={tenant} op="reactivate" label="Reactivate" fixed={fixed} />
            ) : null}
            {chosen.status === 'won' &&
            !chosen.appointment_id &&
            workspace.permissions.has('appointment.create') ? (
              <CrmForm tenant={tenant} op="book" label="Book appointment" fixed={fixed}>
                <div className="form-grid">
                  <label>
                    Branch
                    <select className="input" name="branchId" defaultValue={chosen.branch_id ?? ''} required>
                      <option value="">Select</option>
                      {(branches.data ?? []).map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Service
                    <select className="input" name="serviceId" required>
                      {(services?.data ?? []).map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Provider
                    <select className="input" name="staffId" required>
                      {(staff?.data ?? []).map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.display_name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Start (Pakistan time)
                    <input className="input" name="startsAt" type="datetime-local" required />
                  </label>
                </div>
              </CrmForm>
            ) : null}
            {chosen.appointment_id ? <p>Appointment reference: {chosen.appointment_id}</p> : null}
            {chosen.status !== 'archived' ? (
              <CrmForm tenant={tenant} op="activity" label="Log activity" fixed={{ leadId: chosen.id }}>
                <label>
                  Type
                  <select className="input" name="kind">
                    {['note', 'call', 'meeting', 'email', 'whatsapp'].map((s) => (
                      <option key={s} value={s}>
                        {humanize(s)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Details
                  <textarea className="input" name="body" maxLength={1000} required />
                </label>
              </CrmForm>
            ) : null}
            {chosen.status === 'open' ? (
              <CrmForm tenant={tenant} op="followup" label="Schedule follow-up" fixed={{ leadId: chosen.id }}>
                <label>
                  Title
                  <input className="input" name="title" maxLength={150} required />
                </label>
                <label>
                  Due (Pakistan time)
                  <input className="input" name="dueAt" type="datetime-local" required />
                </label>
              </CrmForm>
            ) : null}
            <h3>Activity timeline</h3>
            <p>Latest 100 of {activities?.count ?? 0} activities</p>
            <DataTable
              columns={['Date', 'Type', 'Details', 'Actor']}
              rowCount={activities?.data?.length ?? 0}
            >
              {(activities?.data ?? []).map((a) => (
                <tr key={a.id}>
                  <td>{date(a.created_at)}</td>
                  <td>{a.kind}</td>
                  <td>{a.body}</td>
                  <td>{names.get(a.actor_id) ?? 'Team member'}</td>
                </tr>
              ))}
            </DataTable>
            <h3>Follow-up history</h3>
            <DataTable columns={['Title', 'Due', 'Status']} rowCount={leadFollowups?.data?.length ?? 0}>
              {(leadFollowups?.data ?? []).map((f) => (
                <tr key={f.id}>
                  <td>{f.title}</td>
                  <td>{date(f.due_at)}</td>
                  <td>
                    <Badge status={f.status} />
                  </td>
                </tr>
              ))}
            </DataTable>
          </Card>
        </>
      ) : null}
      <div className="section-gap" />
      <Card
        title="Pending follow-ups"
        subtitle={
          (followups.count ?? 0) > 100
            ? `Showing the 100 most urgent of ${followups.count} pending follow-ups.`
            : 'Follow-ups that are still to do, most urgent first.'
        }
      >
        <DataTable
          columns={['Lead', 'Title', 'Due (PKT)', 'Status', 'Actions']}
          rowCount={followups.data?.length ?? 0}
        >
          {(followups.data ?? []).map((f) => (
            <tr key={f.id}>
              <td>{rows.find((l) => l.id === f.lead_id)?.name ?? f.lead_id}</td>
              <td>{f.title}</td>
              <td>{date(f.due_at)}</td>
              <td>
                <Badge status={new Date(f.due_at).getTime() <= requestTime ? 'overdue' : 'pending'} />
              </td>
              <td>
                <CrmForm
                  tenant={tenant}
                  op="finish_followup"
                  label="Complete"
                  fixed={{ followupId: f.id, status: 'done' }}
                />
                <CrmForm
                  tenant={tenant}
                  op="finish_followup"
                  label="Cancel"
                  fixed={{ followupId: f.id, status: 'cancelled' }}
                />
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card
        title="Sales performance"
        subtitle="Conversion rate = won / (won + lost). Archived and open leads are excluded."
      >
        <p>
          Won: {totals?.won_leads ?? 0} · Lost: {totals?.lost_leads ?? 0} · Conversion:{' '}
          {(totals?.won_leads ?? 0) + (totals?.lost_leads ?? 0) > 0
            ? Math.round(
                (100 * (totals?.won_leads ?? 0)) / ((totals?.won_leads ?? 0) + (totals?.lost_leads ?? 0)),
              )
            : 0}
          %
        </p>
        <DataTable
          columns={['Assignee', 'Open', 'Won', 'Lost', 'Pipeline value']}
          rowCount={performance.data?.length ?? 0}
        >
          {(performance.data ?? []).map((p) => (
            <tr key={p.assignee_id ?? 'unassigned'}>
              <td>{names.get(p.assignee_id ?? '') ?? 'Unassigned / former member'}</td>
              <td>{p.open_leads}</td>
              <td>{p.won_leads}</td>
              <td>{p.lost_leads}</td>
              <td>{money(p.pipeline_paisa)}</td>
            </tr>
          ))}
        </DataTable>
      </Card>
    </>
  );
}
