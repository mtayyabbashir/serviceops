import { Badge, Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { CampaignForm } from '@/components/campaigns/CampaignForm';
import { getAssurance, requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { segments } from '@/modules/campaigns/schema';
import type { Database } from '@/lib/supabase/database.types';

type Template = Database['public']['Tables']['campaign_templates']['Row'];
type Campaign = Database['public']['Tables']['campaigns']['Row'];
type Branch = { id: string; name: string };
const localTime = (s: string) => new Date(s).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' });

function TemplateFields({ template }: { template?: Template }) {
  return (
    <div className="form-grid">
      <label>
        Template name
        <input className="input" name="name" required maxLength={100} defaultValue={template?.name} />
      </label>
      <label>
        Email subject
        <input className="input" name="subject" required maxLength={120} defaultValue={template?.subject} />
      </label>
      <label>
        Message
        <textarea
          className="input"
          name="body"
          required
          maxLength={1800}
          rows={6}
          defaultValue={template?.body}
        />
      </label>
      <p>
        Plain text only. The business name, marketing disclosure and unsubscribe link are added automatically.
      </p>
    </div>
  );
}

function CampaignFields({
  templates,
  branches,
  campaign,
}: {
  templates: Template[];
  branches: Branch[];
  campaign?: Campaign;
}) {
  return (
    <div className="form-grid">
      <label>
        Campaign name
        <input className="input" name="name" required maxLength={100} defaultValue={campaign?.name} />
      </label>
      <label>
        Template
        <select
          aria-label="Template"
          className="input"
          name="templateId"
          required
          defaultValue={campaign?.template_id ?? ''}
        >
          <option value="">Choose a template</option>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Customer segment
        <select className="input" name="segment" defaultValue={campaign?.segment ?? 'all'}>
          {segments.map((s) => (
            <option key={s} value={s}>
              {s === 'all' ? 'All opted-in customers' : s}
            </option>
          ))}
        </select>
      </label>
      <label>
        Preferred branch
        <select className="input" name="branchId" defaultValue={campaign?.branch_id ?? ''}>
          <option value="">All branches</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export default async function CampaignsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ campaign?: string; page?: string; customer?: string; status?: string }>;
}) {
  const { tenant } = await params;
  const q = await searchParams;
  const w = await requireWorkspace(tenant, '/app/' + tenant + '/campaigns');
  if (!w.permissions.has('messaging.manage'))
    return <PageHead title="No access" subtitle="Messaging & campaigns" />;
  const db = await createSupabaseServerClient();
  const id = w.tenant.id;
  const page = /^\d{1,5}$/.test(q.page ?? '') ? Math.max(1, Number(q.page)) : 1;
  const statuses = ['draft', 'scheduled', 'dispatching', 'dispatched', 'cancelled'];
  const status = statuses.includes(q.status ?? '') ? q.status! : 'all';
  let list = db.from('campaigns').select('*', { count: 'exact' }).eq('tenant_id', id);
  if (status !== 'all') list = list.eq('status', status);
  const search = (q.customer ?? '')
    .trim()
    .slice(0, 100)
    .replace(/[%,_\\]/g, '');
  let customerQuery = db
    .from('customers')
    .select('id,full_name,email,marketing_opt_in')
    .eq('tenant_id', id)
    .eq('status', 'active')
    .not('email', 'is', null);
  if (search) customerQuery = customerQuery.ilike('full_name', '%' + search + '%');
  const [templates, branches, campaigns, customers, consents] = await Promise.all([
    db
      .from('campaign_templates')
      .select('*', { count: 'exact' })
      .eq('tenant_id', id)
      .order('created_at', { ascending: false })
      .limit(100),
    db.from('branches').select('id,name').eq('tenant_id', id).eq('status', 'active').order('name'),
    list
      .order('created_at', { ascending: false })
      .order('id')
      .range((page - 1) * 30, page * 30 - 1),
    w.permissions.has('customer.view') && w.permissions.has('customer.update')
      ? customerQuery.order('full_name').limit(100)
      : null,
    db
      .from('campaign_consents')
      .select('customer_id,opted_in,updated_at,source')
      .eq('tenant_id', id)
      .order('updated_at', { ascending: false })
      .limit(100),
  ]);
  if ([templates, branches, campaigns, customers, consents].some((r) => r?.error))
    throw new Error('Unable to load campaigns');
  const active = (templates.data ?? []).filter((t) => t.active);
  const rows = campaigns.data ?? [];
  const selected = rows.find((c) => c.id === q.campaign);
  const selectedTemplate = selected ? templates.data?.find((t) => t.id === selected.template_id) : undefined;
  const preview =
    selected?.status === 'draft'
      ? await db.rpc('campaign_preview', {
          p_tenant_id: id,
          p_segment: selected.segment,
          ...(selected.branch_id ? { p_branch_id: selected.branch_id } : {}),
        })
      : null;
  if (preview?.error) throw new Error('Unable to preview audience');
  const count = Number(preview?.data ?? 0);
  const stats = await db.rpc('campaign_page_stats', {
    p_tenant_id: id,
    p_campaign_ids: rows.map((c) => c.id),
  });
  if (stats.error) throw new Error('Unable to load campaign statistics');
  const counts = stats.data ?? [];
  const total = (campaignId: string, state?: string) =>
    counts
      .filter((r) => r.campaign_id === campaignId && (!state || r.status === state))
      .reduce((sum, r) => sum + Number(r.total), 0);
  const url = (p: number, campaign?: string) =>
    '?page=' + p + '&status=' + status + (campaign ? '&campaign=' + campaign : '');
  const names = new Map((customers?.data ?? []).map((c) => [c.id, c.full_name]));
  const assurance = await getAssurance(w.tenant.id);
  const sendingEnabled = process.env.CAMPAIGN_EMAIL_ENABLED === 'true';
  return (
    <>
      <PageHead
        title="Messaging & campaigns"
        subtitle="Manage consent-based email campaigns and view delivery outcomes."
        actions={
          <a className="btn" href={'/app/' + tenant + '/marketing'}>
            WhatsApp appointment notifications
          </a>
        }
      />
      <div className="grid four">
        <Stat label="Campaigns in filter" value={campaigns.count ?? 0} />
        <Stat label="Templates" value={templates.count ?? 0} />
        <Stat label="Email delivery" value={sendingEnabled ? 'Enabled' : 'Disabled'} />
        <Stat label="Audience cap" value={500} detail="Per campaign" />
      </div>
      <div className="section-gap" />
      {assurance.aal !== 'aal2' ? (
        <Card title="Two-step verification required">
          <p>Campaign changes require a verified two-step sign-in.</p>
          <a className="btn" href={'/app/' + tenant + '/profile'}>
            Set up two-step verification in your profile
          </a>
        </Card>
      ) : null}
      {!sendingEnabled ? (
        <Card title="Live sending disabled">
          <p>
            Drafts and schedules can be prepared. The platform must enable campaign email delivery and the
            authenticated scheduler before messages are sent.
          </p>
        </Card>
      ) : null}
      <div className="section-gap" />
      <Card title="Reusable email templates">
        <CampaignForm tenant={tenant} op="template_create" label="Create template">
          <TemplateFields />
        </CampaignForm>
        <p>Latest 100 templates. Existing scheduled campaigns retain their content snapshot.</p>
        <DataTable
          columns={['Template', 'Subject', 'Status', 'Actions']}
          rowCount={templates.data?.length ?? 0}
        >
          {(templates.data ?? []).map((t) => (
            <tr key={t.id}>
              <td>{t.name}</td>
              <td>{t.subject}</td>
              <td>
                <Badge status={t.active ? 'active' : 'archived'} />
              </td>
              <td>
                {t.active ? (
                  <details>
                    <summary>Edit or archive</summary>
                    <CampaignForm
                      key={t.id + ':' + t.version}
                      tenant={tenant}
                      op="template_edit"
                      label="Save template"
                      fixed={{ templateId: t.id, version: t.version }}
                    >
                      <TemplateFields template={t} />
                    </CampaignForm>
                    <CampaignForm
                      tenant={tenant}
                      op="template_archive"
                      label="Archive template"
                      fixed={{ templateId: t.id, version: t.version }}
                    />
                  </details>
                ) : null}
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card title="Create campaign">
        {active.length ? (
          <CampaignForm tenant={tenant} op="create" label="Create draft">
            <CampaignFields templates={active} branches={branches.data ?? []} />
          </CampaignForm>
        ) : (
          <p>Create an active template first.</p>
        )}
      </Card>
      <div className="section-gap" />
      <Card title="Campaign history" subtitle="Dispatched means handed to the outbox, not delivered.">
        <form method="get" className="toolbar">
          <label>
            Status
            <select name="status" className="input" defaultValue={status}>
              <option value="all">All</option>
              {statuses.map((s) => (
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
        <DataTable
          columns={['Campaign', 'Segment', 'Status', 'Scheduled (PKT)', 'Audience', 'Delivered']}
          rowCount={rows.length}
        >
          {rows.map((c) => (
            <tr key={c.id}>
              <td>
                <a href={url(page, c.id)}>{c.name}</a>
              </td>
              <td>{c.segment}</td>
              <td>
                <Badge status={c.status} />
              </td>
              <td>{c.scheduled_at ? localTime(c.scheduled_at) : '—'}</td>
              <td>{total(c.id)}</td>
              <td>{total(c.id, 'delivered')}</td>
            </tr>
          ))}
        </DataTable>
        <p>
          Page {page} · {campaigns.count ?? 0} campaigns
        </p>
        {page > 1 ? (
          <a className="btn" href={url(page - 1)}>
            Previous
          </a>
        ) : null}
        {page * 30 < (campaigns.count ?? 0) ? (
          <a className="btn" href={url(page + 1)}>
            Next
          </a>
        ) : null}
      </Card>
      {selected ? (
        <>
          <div className="section-gap" />
          <Card title={selected.name} subtitle={selected.status}>
            {selected.status === 'draft' ? (
              <>
                <CampaignForm
                  key={selected.id + ':' + selected.version}
                  tenant={tenant}
                  op="edit"
                  label="Save campaign"
                  fixed={{ campaignId: selected.id, version: selected.version }}
                >
                  <CampaignFields campaign={selected} templates={active} branches={branches.data ?? []} />
                </CampaignForm>
                <h3>Audience and message preview</h3>
                <p>
                  <strong>{count}</strong> distinct eligible email addresses. Only explicitly opted-in, active
                  customers with matching current addresses are included.
                </p>
                {selectedTemplate?.active ? (
                  <>
                    <p>
                      <strong>Subject:</strong> {selectedTemplate.subject}
                    </p>
                    <p style={{ whiteSpace: 'pre-wrap' }}>{selectedTemplate.body}</p>
                  </>
                ) : (
                  <p>Template unavailable. Select an active template.</p>
                )}
                {count > 0 && count <= 500 && selectedTemplate?.active ? (
                  <CampaignForm
                    tenant={tenant}
                    op="schedule"
                    label="Confirm and schedule"
                    fixed={{
                      campaignId: selected.id,
                      version: selected.version,
                      expectedCount: count,
                      templateVersion: selectedTemplate.version,
                    }}
                  >
                    <label>
                      Delivery date and time (Pakistan time)
                      <input className="input" type="datetime-local" name="scheduledAt" required />
                    </label>
                    <label>
                      <input type="checkbox" name="confirmed" required /> Confirm this message and audience of{' '}
                      {count} addresses.
                    </label>
                  </CampaignForm>
                ) : (
                  <p>Select an active template and an audience between 1 and 500.</p>
                )}
              </>
            ) : (
              <>
                <p>
                  <strong>Scheduled subject:</strong> {selected.subject ?? '—'}
                </p>
                <p style={{ whiteSpace: 'pre-wrap' }}>{selected.body ?? ''}</p>
                <h3>Delivery outcomes</h3>
                <DataTable
                  columns={['Status', 'Recipients']}
                  rowCount={counts.filter((r) => r.campaign_id === selected.id).length}
                >
                  {counts
                    .filter((r) => r.campaign_id === selected.id)
                    .map((r) => (
                      <tr key={r.status}>
                        <td>
                          <Badge status={r.status} />
                        </td>
                        <td>{Number(r.total)}</td>
                      </tr>
                    ))}
                </DataTable>
              </>
            )}
            {selected.status !== 'cancelled' ? (
              <CampaignForm
                tenant={tenant}
                op="cancel"
                label="Cancel campaign and unsent messages"
                fixed={{ campaignId: selected.id, version: selected.version }}
              />
            ) : null}
          </Card>
        </>
      ) : null}
      <div className="section-gap" />
      <Card
        title="Email marketing consent"
        subtitle="Separate explicit consent for the current email address is required, in addition to general marketing opt-in."
      >
        {customers ? (
          <>
            <form method="get" className="toolbar">
              <label>
                Search customer name
                <input name="customer" className="input" defaultValue={search} />
              </label>
              <button className="btn" type="submit">
                Search
              </button>
            </form>
            <CampaignForm tenant={tenant} op="consent" label="Record consent decision">
              <label>
                Customer
                <select name="customerId" className="input" required>
                  <option value="">Choose customer</option>
                  {(customers.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name} — {c.email} ({c.marketing_opt_in ? 'marketing opted in' : 'not opted in'})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Decision
                <select name="choice" className="input">
                  <option value="withdraw">Withdraw</option>
                  <option value="grant">Explicit email opt-in</option>
                </select>
              </label>
              <label>
                Source
                <select name="source" className="input">
                  <option value="written">Written</option>
                  <option value="online">Online</option>
                  <option value="verbal">Verbal</option>
                </select>
              </label>
              <label>
                <input type="checkbox" name="confirmed" /> Customer explicitly agreed to marketing at this
                email address (required for opt-in).
              </label>
            </CampaignForm>
          </>
        ) : (
          <p>Customer view and update permissions are required to record consent.</p>
        )}
        <DataTable
          columns={['Customer', 'Consent', 'Source', 'Updated']}
          rowCount={consents.data?.length ?? 0}
        >
          {(consents.data ?? []).map((c) => (
            <tr key={c.customer_id}>
              <td>{names.get(c.customer_id) ?? c.customer_id}</td>
              <td>
                <Badge status={c.opted_in ? 'active' : 'withdrawn'} />
              </td>
              <td>{c.source}</td>
              <td>{localTime(c.updated_at)}</td>
            </tr>
          ))}
        </DataTable>
      </Card>
    </>
  );
}
