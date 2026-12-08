import { Badge, Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { SupportForm } from './SupportForm';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import {
  accessSchema,
  summarySchema,
  categories,
  priorities,
  statuses,
  local,
} from '@/modules/support/schema';
import { getClaims } from '@/modules/tenancy/context';
import { humanize } from '@/lib/format';

const PRIORITY_ORDER = ['urgent', 'high', 'medium', 'low'];

export type SupportQuery = {
  status?: string;
  priority?: string;
  category?: string;
  page?: string;
  ticket?: string;
  q?: string;
};
const options = (items: readonly string[]) =>
  items.map((v) => (
    <option key={v} value={v}>
      {v.replaceAll('_', ' ')}
    </option>
  ));
const bodyField = (label = 'Message') => (
  <label>
    {label}
    <textarea name="body" className="input" required maxLength={5000} rows={4} />
  </label>
);
export async function SupportWorkspace({
  slug,
  query,
  staff = false,
}: {
  slug?: string;
  query: SupportQuery;
  staff?: boolean;
}) {
  const db = await createSupabaseServerClient();
  const claims = await getClaims();
  const accessResult = await db.rpc('support_access');
  const access = accessSchema.safeParse(accessResult.data);
  if (accessResult.error || !access.success || !claims?.sub)
    return <PageHead title="Support access unavailable" />;
  const admin = staff && access.data.admin;
  if (staff && !admin && !access.data.agent)
    return (
      <PageHead
        title="Support access unavailable"
        subtitle="An active support grant and verified MFA are required."
      />
    );
  const business = slug ? await db.rpc('support_business', { p_slug: slug }) : null;
  if (!staff && (!business?.data?.length || business.error))
    return (
      <PageHead title="Support access unavailable" subtitle="An active business membership is required." />
    );
  const tenant = business?.data?.[0];
  const page = /^\d{1,5}$/.test(query.page ?? '') ? Math.max(1, Number(query.page)) : 1;
  const status = (statuses as readonly string[]).includes(query.status ?? '') ? query.status! : '';
  const priority = (priorities as readonly string[]).includes(query.priority ?? '') ? query.priority! : '';
  const category = (categories as readonly string[]).includes(query.category ?? '') ? query.category! : '';
  const search = (query.q ?? '')
    .trim()
    .slice(0, 100)
    .replace(/[%_\\]/g, ' ');
  let tickets = db.from('support_tickets').select('*', { count: 'exact' });
  if (tenant) tickets = tickets.eq('tenant_id', tenant.tenant_id);
  if (staff && !admin) tickets = tickets.or('assignee_id.is.null,assignee_id.eq.' + claims.sub);
  if (status) tickets = tickets.eq('status', status);
  if (priority) tickets = tickets.eq('priority', priority);
  if (category) tickets = tickets.eq('category', category);
  if (search) tickets = tickets.ilike('subject', '%' + search + '%');
  const [list, metrics, articles, agents, slas] = await Promise.all([
    tickets
      .order('updated_at', { ascending: false })
      .order('id')
      .range((page - 1) * 30, page * 30 - 1),
    db.rpc('support_summary', tenant ? { p_tenant_id: tenant.tenant_id } : {}),
    admin
      ? db.from('support_articles').select('*').order('updated_at', { ascending: false }).limit(100)
      : db
          .from('support_articles')
          .select('*')
          .eq('status', 'published')
          .order('updated_at', { ascending: false })
          .limit(100),
    admin ? db.from('support_agents').select('*').order('display_name').limit(100) : Promise.resolve(null),
    admin ? db.from('support_sla').select('*').order('priority') : Promise.resolve(null),
  ]);
  if (list.error || metrics.error || articles.error || agents?.error || slas?.error)
    throw new Error('Unable to load support desk');
  const m = summarySchema.parse(metrics.data);
  const rows = list.data ?? [];
  const labels = await db.rpc('support_ticket_labels', { p_ids: rows.map((t) => t.id) });
  if (labels.error) throw new Error('Unable to load ticket labels');
  const selected = rows.find((t) => t.id === query.ticket);
  const [messages, events] = selected
    ? await Promise.all([
        db
          .from('support_messages')
          .select('*')
          .eq('tenant_id', selected.tenant_id)
          .eq('ticket_id', selected.id)
          .order('created_at', { ascending: false })
          .order('id')
          .limit(100),
        db
          .from('support_events')
          .select('*')
          .eq('tenant_id', selected.tenant_id)
          .eq('ticket_id', selected.id)
          .order('created_at', { ascending: false })
          .order('id')
          .limit(100),
      ])
    : [null, null];
  if (messages?.error || events?.error) throw new Error('Unable to load conversation');
  const params = (n: number, id?: string) =>
    '?' +
    new URLSearchParams({
      page: String(n),
      status,
      priority,
      category,
      q: search,
      ...(id ? { ticket: id } : {}),
    }).toString();
  const fixed = selected
    ? { ticketId: selected.id, version: selected.version, side: staff ? 'staff' : 'tenant' }
    : {};
  const closed = selected && ['resolved', 'closed'].includes(selected.status);
  const mayAct = staff && (admin || selected?.assignee_id === claims.sub);
  const activeAgents = (agents?.data ?? []).filter((a) => a.active);
  return (
    <>
      <PageHead
        eyebrow={staff ? 'SAAS ADMIN CONSOLE' : undefined}
        title={staff ? 'Support desk' : 'Help & support'}
        subtitle={
          staff
            ? 'Triage, resolve and track business support tickets.'
            : (tenant?.name ?? '') +
              ' · Contact ServiceOps support. Do not include passwords, payment card details or patient records.'
        }
      />
      <div className="grid four">
        <Stat label="Open tickets" value={m.open} />
        <Stat label="Unassigned" value={m.unassigned} />
        <Stat label="Escalated" value={m.escalated} />
        <Stat label="Resolved" value={m.resolved} />
        {staff ? (
          <>
            <Stat label="Response SLA breaches" value={m.response_breached} />
            <Stat label="Resolution SLA breaches" value={m.resolution_breached} />
            <Stat
              label="Average first response"
              value={m.avg_response_minutes === null ? '—' : Math.round(m.avg_response_minutes) + ' min'}
            />
            <Stat
              label="Average resolution"
              value={m.avg_resolution_minutes === null ? '—' : Math.round(m.avg_resolution_minutes) + ' min'}
            />
            <Stat
              label="Satisfaction"
              value={m.average_rating === null ? '—' : m.average_rating.toFixed(1) + ' / 5'}
              detail={m.ratings + ' ratings'}
            />
          </>
        ) : null}
      </div>
      {!staff && slug ? (
        <>
          <div className="section-gap" />
          <Card title="Create support ticket">
            <SupportForm op="create" label="Submit ticket" fixed={{ slug }}>
              <label>
                Subject
                <input name="subject" className="input" required minLength={3} maxLength={160} />
              </label>
              <label>
                Category
                <select name="category" className="input">
                  {options(categories)}
                </select>
              </label>
              <label>
                Priority
                <select name="priority" className="input" defaultValue="medium">
                  {options(priorities)}
                </select>
              </label>
              {bodyField('Describe the issue')}
            </SupportForm>
          </Card>
        </>
      ) : null}
      <div className="section-gap" />
      <Card title="Ticket queue" subtitle="Filter tickets by status, priority, category or subject.">
        <form method="get" className="form-grid">
          <label>
            Search subject
            <input name="q" className="input" defaultValue={search} maxLength={100} />
          </label>
          <label>
            Status
            <select name="status" className="input" defaultValue={status}>
              <option value="">All</option>
              {options(statuses)}
            </select>
          </label>
          <label>
            Priority
            <select name="priority" className="input" defaultValue={priority}>
              <option value="">All</option>
              {options(priorities)}
            </select>
          </label>
          <label>
            Category
            <select name="category" className="input" defaultValue={category}>
              <option value="">All</option>
              {options(categories)}
            </select>
          </label>
          <button className="btn" type="submit">
            Filter
          </button>
        </form>
        <DataTable
          columns={['Ticket', 'Priority / category', 'Status', 'Response due (PKT)', 'Resolution due (PKT)']}
          rowCount={rows.length}
        >
          {rows.map((t) => (
            <tr key={t.id}>
              <td>
                <a href={params(page, t.id)}>{t.subject}</a>
                <p>
                  {t.id.slice(0, 8)}
                  {staff
                    ? ' · Business ' +
                      (labels.data?.find((l) => l.ticket_id === t.id)?.business_name ??
                        t.tenant_id.slice(0, 8))
                    : ''}
                </p>
              </td>
              <td>
                <Badge status={t.priority} />
                <p>{t.category}</p>
              </td>
              <td>
                <Badge status={t.status} />
                {t.escalated_at && !['resolved', 'closed'].includes(t.status) ? <p>Escalated</p> : null}
              </td>
              <td>
                {local(t.response_due_at)}
                {t.response_breached_at ? <p>Breached</p> : null}
              </td>
              <td>
                {local(t.resolution_due_at)}
                {t.resolution_breached_at ? <p>Breached</p> : null}
              </td>
            </tr>
          ))}
        </DataTable>
        <p>
          Page {page} · {list.count ?? 0} tickets
        </p>
        {page > 1 ? (
          <a className="btn" href={params(page - 1)}>
            Previous
          </a>
        ) : null}
        {page * 30 < (list.count ?? 0) ? (
          <a className="btn" href={params(page + 1)}>
            Next
          </a>
        ) : null}
      </Card>
      {selected ? (
        <>
          <div className="section-gap" />
          <Card
            title={selected.subject}
            subtitle={selected.id + ' · ' + selected.status.replaceAll('_', ' ')}
          >
            <p>
              Assigned:{' '}
              {selected.assignee_id
                ? (labels.data?.find((l) => l.ticket_id === selected.id)?.agent_name ?? 'Support agent')
                : 'Unassigned'}{' '}
              · Priority: {selected.priority}
            </p>
            <h3>Conversation (latest 100)</h3>
            {(messages?.data ?? [])
              .filter((msg) => staff || !msg.internal)
              .slice()
              .reverse()
              .map((msg) => (
                <div className="card" key={msg.id}>
                  <p>
                    <strong>
                      {msg.internal
                        ? 'Internal note'
                        : msg.author_type === 'support'
                          ? 'Support'
                          : 'Business'}
                    </strong>{' '}
                    · {local(msg.created_at)}
                  </p>
                  <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{msg.body}</p>
                </div>
              ))}
            {!closed && (!staff || mayAct) ? (
              <SupportForm
                key={selected.id + ':reply:' + selected.version}
                op="reply"
                label="Send reply"
                fixed={fixed}
              >
                {bodyField()}
              </SupportForm>
            ) : null}
            {!closed && mayAct ? (
              <SupportForm
                key={selected.id + ':note:' + selected.version}
                op="reply"
                label="Add private internal note"
                fixed={{ ...fixed, internal: true }}
              >
                {bodyField('Internal note (support staff only)')}
              </SupportForm>
            ) : null}
            {staff && !closed && !selected.assignee_id && access.data.agent ? (
              <SupportForm op="claim" label="Claim ticket" fixed={fixed} />
            ) : null}
            {admin ? (
              <SupportForm op="assign" label="Assign / reassign" fixed={fixed}>
                <label>
                  Agent
                  <select name="assigneeId" className="input" defaultValue={selected.assignee_id ?? ''}>
                    <option value="">Unassigned</option>
                    {activeAgents.map((a) => (
                      <option key={a.user_id} value={a.user_id}>
                        {a.display_name}
                      </option>
                    ))}
                  </select>
                </label>
              </SupportForm>
            ) : null}
            {mayAct && !closed ? (
              <>
                <SupportForm op="priority" label="Update priority" fixed={fixed}>
                  <label>
                    Priority
                    <select name="priority" className="input" defaultValue={selected.priority}>
                      {options(priorities)}
                    </select>
                  </label>
                </SupportForm>
                <SupportForm op="escalate" label="Escalate ticket" fixed={fixed} />
                <SupportForm op="status" label="Update status" fixed={fixed}>
                  <label>
                    Status
                    <select name="status" className="input">
                      {options(['in_progress', 'waiting_customer', 'resolved'])}
                    </select>
                  </label>
                </SupportForm>
              </>
            ) : null}
            {mayAct && selected.status === 'resolved' ? (
              <SupportForm op="status" label="Close ticket" fixed={{ ...fixed, status: 'closed' }}>
                <input type="hidden" name="status" value="closed" />
              </SupportForm>
            ) : null}
            {!staff && closed && !selected.rated_at ? (
              <>
                <SupportForm op="reopen" label="Reopen ticket (within 7 days)" fixed={fixed} />
                {selected.requester_id === claims.sub ? (
                  <SupportForm op="rate" label="Submit satisfaction rating" fixed={fixed}>
                    <label>
                      Rating
                      <select name="rating" className="input">
                        {[5, 4, 3, 2, 1].map((r) => (
                          <option key={r} value={r}>
                            {r} of 5
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Feedback
                      <textarea name="comment" className="input" maxLength={500} />
                    </label>
                  </SupportForm>
                ) : null}
              </>
            ) : null}
            {selected.rating ? (
              <p>
                Rating: {selected.rating}/5 · {selected.rating_comment}
              </p>
            ) : null}
            <h3>Activity history (latest 100)</h3>
            {(events?.data ?? [])
              .filter((e) => staff || !e.internal)
              .map((e) => (
                <p key={e.id}>
                  {local(e.created_at)} · {e.action.replaceAll('_', ' ')}
                </p>
              ))}
          </Card>
        </>
      ) : null}
      <div className="section-gap" />
      <Card title="Knowledge base" subtitle="Published help articles.">
        {(articles.data ?? []).map((a) => (
          <details key={a.id}>
            <summary>
              {a.title} · {a.category}
              {admin ? ' · ' + a.status : ''}
            </summary>
            <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{a.body}</p>
            {admin ? (
              <>
                <SupportForm
                  op="article_save"
                  label="Save as draft"
                  fixed={{ articleId: a.id, version: a.version }}
                >
                  <label>
                    Title
                    <input name="title" className="input" required defaultValue={a.title} maxLength={160} />
                  </label>
                  <label>
                    Category
                    <select name="category" className="input" defaultValue={a.category}>
                      {options(categories)}
                    </select>
                  </label>
                  <label>
                    Article
                    <textarea
                      name="body"
                      className="input"
                      required
                      maxLength={20000}
                      defaultValue={a.body}
                    />
                  </label>
                </SupportForm>
                <SupportForm
                  op="article_status"
                  label={a.status === 'published' ? 'Unpublish' : 'Publish'}
                  fixed={{
                    articleId: a.id,
                    version: a.version,
                    status: a.status === 'published' ? 'draft' : 'published',
                  }}
                />
                <SupportForm
                  op="article_status"
                  label="Archive"
                  fixed={{ articleId: a.id, version: a.version, status: 'archived' }}
                />
              </>
            ) : null}
          </details>
        ))}
        {admin ? (
          <SupportForm op="article_save" label="Create article draft" fixed={{ articleId: '', version: 0 }}>
            <label>
              Title
              <input name="title" className="input" required maxLength={160} />
            </label>
            <label>
              Category
              <select name="category" className="input">
                {options(categories)}
              </select>
            </label>
            <label>
              Article
              <textarea name="body" className="input" required maxLength={20000} />
            </label>
          </SupportForm>
        ) : null}
        {!articles.data?.length && !admin ? <p>No published articles yet.</p> : null}
      </Card>
      {admin ? (
        <>
          <div className="section-gap" />
          <Card
            title="Support team"
            subtitle="Grant helpdesk-only access to an existing authenticated user with verified MFA."
          >
            <SupportForm op="agent_save" label="Save support agent">
              <label>
                Existing user UUID
                <input name="userId" className="input" required />
              </label>
              <label>
                Display name
                <input name="name" className="input" required minLength={2} maxLength={100} />
              </label>
              <label>
                <input name="active" type="checkbox" defaultChecked />
                Active
              </label>
            </SupportForm>
            <DataTable columns={['Agent', 'User ID', 'Status', 'Grant']} rowCount={agents?.data?.length ?? 0}>
              {(agents?.data ?? []).map((a) => (
                <tr key={a.user_id}>
                  <td>{a.display_name}</td>
                  <td>{a.user_id}</td>
                  <td>
                    <Badge status={a.active ? 'active' : 'inactive'} />
                  </td>
                  <td>
                    <SupportForm op="agent_save" label={a.active ? 'Revoke access' : 'Restore access'}>
                      <input name="userId" type="hidden" value={a.user_id} />
                      <input name="name" type="hidden" value={a.display_name} />
                      {!a.active ? <input name="active" type="hidden" value="on" /> : null}
                    </SupportForm>
                  </td>
                </tr>
              ))}
            </DataTable>
          </Card>
          <div className="section-gap" />
          <Card
            title="SLA and escalation rules"
            subtitle="Times are in minutes (60 = 1 hour, 1440 = 1 day), counted around the clock. Changes apply to new tickets; waiting for the customer does not pause the clock."
          >
            {[...(slas?.data ?? [])]
              .sort((a, b) => PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority))
              .map((s) => (
                <SupportForm
                  key={s.priority + ':' + s.version}
                  op="sla_save"
                  label={'Save ' + s.priority + ' SLA'}
                  fixed={{ priority: s.priority, version: s.version }}
                >
                  <strong>{humanize(s.priority)} priority</strong>
                  <label>
                    First response (minutes)
                    <input
                      name="responseMinutes"
                      type="number"
                      className="input"
                      required
                      min={5}
                      max={10080}
                      defaultValue={s.response_minutes}
                    />
                  </label>
                  <label>
                    Resolution (minutes)
                    <input
                      name="resolutionMinutes"
                      type="number"
                      className="input"
                      required
                      min={5}
                      max={43200}
                      defaultValue={s.resolution_minutes}
                    />
                  </label>
                </SupportForm>
              ))}
          </Card>
        </>
      ) : null}
    </>
  );
}
