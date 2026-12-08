import { Badge, Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { WhatsAppForm } from '@/components/whatsapp/WhatsAppForm';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { humanize } from '@/lib/format';

export default async function MarketingPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ page?: string; status?: string; customer?: string }>;
}) {
  const { tenant } = await params;
  const q = await searchParams;
  const w = await requireWorkspace(tenant, `/app/${tenant}/marketing`);
  if (!w.permissions.has('messaging.manage'))
    return <PageHead title="No access" subtitle="Messaging & campaigns" />;
  const db = await createSupabaseServerClient();
  const id = w.tenant.id;
  const page = /^\d{1,5}$/.test(q.page ?? '') ? Math.max(1, Number(q.page)) : 1;
  const statuses = ['queued', 'sending', 'accepted', 'delivered', 'read', 'failed', 'cancelled', 'unknown'];
  const status = statuses.includes(q.status ?? '') ? q.status! : 'all';
  let messages = db.from('whatsapp_messages').select('*', { count: 'exact' }).eq('tenant_id', id);
  if (status !== 'all') messages = messages.eq('status', status);
  let customerQuery = db
    .from('customers')
    .select('id,full_name,phone_e164')
    .eq('tenant_id', id)
    .eq('status', 'active')
    .not('phone_e164', 'is', null);
  const search = (q.customer ?? '')
    .trim()
    .slice(0, 100)
    .replace(/[%,_\\]/g, '');
  if (search) customerQuery = customerQuery.ilike('full_name', '%' + search + '%');
  const [settings, customers, consents, history] = await Promise.all([
    db.from('whatsapp_settings').select('*').eq('tenant_id', id).maybeSingle(),
    w.permissions.has('customer.update') && w.permissions.has('customer.view')
      ? customerQuery.order('full_name').limit(100)
      : null,
    db
      .from('whatsapp_consents')
      .select('*', { count: 'exact' })
      .eq('tenant_id', id)
      .order('updated_at', { ascending: false })
      .limit(100),
    messages
      .order('created_at', { ascending: false })
      .order('id')
      .range((page - 1) * 50, page * 50 - 1),
  ]);
  if ([settings, customers, consents, history].some((r) => r?.error))
    throw new Error('Unable to load WhatsApp workspace');
  const configured = process.env.WHATSAPP_ENABLED === 'true' && process.env.WHATSAPP_TENANT_ID === id;
  const url = (p: number) => `?page=${p}&status=${status}`;
  const names = new Map((customers?.data ?? []).map((c) => [c.id, c.full_name]));
  return (
    <>
      <PageHead
        title="Messaging & campaigns"
        subtitle="WhatsApp Business appointment confirmations and reminders."
      />
      <div className="grid four">
        <Stat label="Integration" value={configured ? 'Enabled in environment' : 'Not enabled'} />
        <Stat label="Notification policy" value={settings.data?.enabled ? 'Enabled' : 'Disabled'} />
        <Stat label="Matching messages" value={history.count ?? 0} />
        <Stat label="Consent records" value={consents.count ?? 0} />
      </div>
      <div className="section-gap" />
      <Card
        title="Appointment notification settings"
        subtitle="Requires MFA and messaging management permission. Only customers with explicit consent receive messages."
      >
        {!configured ? (
          <p role="status">
            Live sending is disabled or this business has not been provisioned. A platform administrator must
            configure the Meta credentials and approved utility templates.
          </p>
        ) : null}
        <WhatsAppForm
          key={settings.data?.version ?? 1}
          tenant={tenant}
          settings={settings.data ?? undefined}
        />
        <p>
          Confirmations and reminders are queued for new or changed confirmed appointments. Delivery requires
          an active worker; queued is not delivered.
        </p>
      </Card>
      <div className="section-gap" />
      <Card
        title="Customer WhatsApp consent"
        subtitle="Consent is separate from marketing opt-in and is bound to the current phone number."
      >
        {customers ? (
          <>
            <form method="get" className="toolbar">
              <label>
                Search customer name
                <input name="customer" className="input" defaultValue={search} />
              </label>
              <button type="submit" className="btn">
                Search
              </button>
            </form>
            <p>Showing up to 100 matching customers; search to find a specific customer.</p>
            <WhatsAppForm tenant={tenant} customers={customers.data ?? []} />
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
              <td>{new Date(c.updated_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}</td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card
        title="Message history"
        subtitle="Unknown outcomes require investigation; the worker does not automatically resend ambiguous requests."
      >
        <form method="get" className="toolbar">
          <label>
            Status
            <select name="status" className="input" defaultValue={status}>
              <option value="all">All statuses</option>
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
          columns={['Appointment reference', 'Type', 'Due (PKT)', 'Status', 'Error']}
          rowCount={history.data?.length ?? 0}
        >
          {(history.data ?? []).map((m) => (
            <tr key={m.id}>
              <td>{m.appointment_id}</td>
              <td>{m.kind}</td>
              <td>{new Date(m.due_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}</td>
              <td>
                <Badge status={m.status} />
              </td>
              <td>{m.error_code ?? '—'}</td>
            </tr>
          ))}
        </DataTable>
        <p>
          Page {page} · {history.count ?? 0} messages
        </p>
        {page > 1 ? (
          <a className="btn" href={url(page - 1)}>
            Previous
          </a>
        ) : null}
        {page * 50 < (history.count ?? 0) ? (
          <a className="btn" href={url(page + 1)}>
            Next
          </a>
        ) : null}
      </Card>
    </>
  );
}
