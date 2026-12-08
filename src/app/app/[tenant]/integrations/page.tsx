import { requestTimestamp } from '@/modules/identity/request-context';
import { AccessRequired, Badge, Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { IntegrationForm } from '@/components/integrations/IntegrationForm';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/modules/tenancy/context';
import { hookEvents, keyList, scopes } from '@/modules/integrations/schema';

const local = (s: string) => new Date(s).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' });
export default async function IntegrationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { tenant } = await params;
  const requestTime = await requestTimestamp();
  const w = await requireWorkspace(tenant, '/app/' + tenant + '/integrations');
  if (!w.permissions.has('settings.manage')) return <PageHead title="Access denied" />;
  const db = await createSupabaseServerClient();
  const q = await searchParams;
  const page = /^\d{1,5}$/.test(q.page ?? '') ? Math.max(1, Number(q.page)) : 1;
  const [keys, branches, hooks, history, usage] = await Promise.all([
    db.rpc('integration_key_list', { p_tenant_id: w.tenant.id }),
    db.from('branches').select('id,name').eq('tenant_id', w.tenant.id).eq('status', 'active').order('name'),
    db
      .from('integration_hooks')
      .select('*')
      .eq('tenant_id', w.tenant.id)
      .order('created_at', { ascending: false }),
    db
      .from('integration_deliveries')
      .select('id,hook_id,status,attempts,http_status,error_code,created_at,next_at', { count: 'exact' })
      .eq('tenant_id', w.tenant.id)
      .order('created_at', { ascending: false })
      .order('id')
      .range((page - 1) * 30, page * 30 - 1),
    db
      .from('integration_usage')
      .select('*')
      .eq('tenant_id', w.tenant.id)
      .order('day', { ascending: false })
      .limit(100),
  ]);
  if (keys.error)
    return (
      <AccessRequired
        title="Integrations"
        reason="Managing API keys and webhooks needs the business settings permission and two-step verification on your account. If you already have the permission, set up two-step verification and sign in again."
        profileHref={'/app/' + w.tenant.slug + '/profile'}
      />
    );
  if (branches.error || hooks.error || history.error || usage.error)
    throw new Error('Unable to load integrations');
  const list = keyList.parse(keys.data);
  const hooksList = hooks.data ?? [];
  const rows = history.data ?? [];
  const branchField = (
    <label>
      Branch scope
      <select name="branchId" className="input">
        <option value="">All branches</option>
        {(branches.data ?? []).map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <>
      <PageHead
        title="Integrations & API"
        subtitle="Manage external read access, webhook destinations and delivery health."
      />
      <div className="grid four">
        <Stat
          label="API endpoint"
          value={process.env.INTEGRATION_API_ENABLED === 'true' ? 'Enabled' : 'Disabled'}
        />
        <Stat
          label="Webhook worker"
          value={process.env.INTEGRATION_WEBHOOK_ENABLED === 'true' ? 'Enabled' : 'Disabled'}
        />
        <Stat
          label="Active keys (latest 100)"
          value={list.filter((k) => !k.revoked_at && Date.parse(k.expires_at) > requestTime).length}
        />
        <Stat label="Enabled webhooks" value={hooksList.filter((h) => h.enabled).length} />
      </div>
      <div className="section-gap" />
      <Card
        title="Create API credential"
        subtitle="Read-only, expiring, tenant-scoped credentials. Never share credentials in URLs."
      >
        <IntegrationForm slug={tenant} op="key_create" label="Generate API key">
          <label>
            Name
            <input name="name" className="input" required maxLength={100} />
          </label>
          {branchField}
          {scopes.map((s) => (
            <label key={s}>
              <input type="checkbox" name="scopes" value={s} />
              {s}
            </label>
          ))}
          <label>
            Expiry in days
            <input name="days" type="number" className="input" min={1} max={365} defaultValue={90} required />
          </label>
        </IntegrationForm>
      </Card>
      <div className="section-gap" />
      <Card title="API credentials">
        <DataTable
          columns={['Name / prefix', 'Scope', 'Expires', 'Last used', 'Actions']}
          rowCount={list.length}
        >
          {list.map((k) => (
            <tr key={k.id}>
              <td>
                {k.name}
                <p>so_live_{k.prefix}…</p>
                <Badge
                  status={
                    k.revoked_at ? 'revoked' : Date.parse(k.expires_at) <= requestTime ? 'expired' : 'active'
                  }
                />
              </td>
              <td>
                {k.scopes.join(', ')}
                <p>
                  {branches.data?.find((b) => b.id === k.branch_id)?.name ??
                    (k.branch_id ? 'Restricted branch' : 'All branches')}
                </p>
              </td>
              <td>{local(k.expires_at)}</td>
              <td>{k.last_used_at ? local(k.last_used_at) : 'Never'}</td>
              <td>
                {!k.revoked_at ? (
                  <>
                    <IntegrationForm
                      slug={tenant}
                      op="key_rotate"
                      label="Rotate key (revokes old)"
                      fixed={{ id: k.id, name: k.name, scopes: k.scopes, branchId: k.branch_id ?? '' }}
                    >
                      <label>
                        New expiry in days
                        <input
                          name="days"
                          type="number"
                          className="input"
                          min={1}
                          max={365}
                          defaultValue={90}
                          required
                        />
                      </label>
                    </IntegrationForm>
                    <IntegrationForm slug={tenant} op="key_revoke" label="Revoke key" fixed={{ id: k.id }} />
                  </>
                ) : null}
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card
        title="Webhook subscriptions"
        subtitle="Only exact HTTPS URLs approved by the platform for your business can receive events. New and rotated hooks are disabled until explicitly enabled."
      >
        <IntegrationForm slug={tenant} op="hook_create" label="Create webhook">
          <label>
            Name
            <input name="name" required className="input" maxLength={100} />
          </label>
          <label>
            Approved HTTPS URL
            <input name="destination" type="url" required className="input" maxLength={500} />
          </label>
          {branchField}
          {hookEvents.map((s) => (
            <label key={s}>
              <input type="checkbox" name="events" value={s} />
              {s}
            </label>
          ))}
        </IntegrationForm>
        <DataTable
          columns={['Webhook', 'Destination', 'Events', 'Status', 'Actions']}
          rowCount={hooksList.length}
        >
          {hooksList.map((h) => (
            <tr key={h.id}>
              <td>{h.name}</td>
              <td>{h.destination}</td>
              <td>{h.events.join(', ')}</td>
              <td>
                <Badge status={h.enabled ? 'enabled' : 'disabled'} />
              </td>
              <td>
                <IntegrationForm
                  slug={tenant}
                  op={h.enabled ? 'hook_disable' : 'hook_enable'}
                  label={h.enabled ? 'Disable' : 'Enable'}
                  fixed={{ id: h.id, version: h.version }}
                />
                <IntegrationForm
                  slug={tenant}
                  op="hook_rotate"
                  label="Rotate signing secret"
                  fixed={{ id: h.id, version: h.version }}
                />
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card
        title="Delivery history"
        subtitle="At-least-once delivery with bounded retries. Receivers must deduplicate by delivery ID."
      >
        <DataTable
          columns={['Webhook', 'Created', 'Status', 'Attempts', 'HTTP / error', 'Next attempt']}
          rowCount={rows.length}
        >
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{hooksList.find((h) => h.id === r.hook_id)?.name ?? r.hook_id}</td>
              <td>{local(r.created_at)}</td>
              <td>
                <Badge status={r.status} />
              </td>
              <td>{r.attempts}</td>
              <td>
                {r.http_status ?? '—'} {r.error_code ?? ''}
              </td>
              <td>{r.status === 'queued' ? local(r.next_at) : '—'}</td>
            </tr>
          ))}
        </DataTable>
        <p>
          Page {page} · {history.count ?? 0} deliveries
        </p>
        {page > 1 ? (
          <a className="btn" href={'?page=' + (page - 1)}>
            Previous
          </a>
        ) : null}
        {page * 30 < (history.count ?? 0) ? (
          <a className="btn" href={'?page=' + (page + 1)}>
            Next
          </a>
        ) : null}
      </Card>
      <div className="section-gap" />
      <Card
        title="API usage"
        subtitle="Latest 100 daily key/endpoint aggregates (UTC). Invalid credentials are not attributed to a tenant."
      >
        <DataTable
          columns={['Date', 'Key', 'Endpoint', 'Successful', 'Denied by scope/access']}
          rowCount={usage.data?.length ?? 0}
        >
          {(usage.data ?? []).map((u) => (
            <tr key={u.key_id + u.day + u.endpoint}>
              <td>{u.day}</td>
              <td>{list.find((k) => k.id === u.key_id)?.name ?? u.key_id}</td>
              <td>{u.endpoint}</td>
              <td>{u.success_count}</td>
              <td>{u.denied_count}</td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card title="Developer quick start">
        <p>
          Send an Authorization: Bearer header to GET /api/v1/branches, /api/v1/services or
          /api/v1/appointments. Query parameters: limit (1–100), after (cursor). Each key is limited to 60
          requests per minute and 5,000 per UTC day. Webhooks carry X-ServiceOps-Delivery,
          X-ServiceOps-Timestamp and X-ServiceOps-Signature. See the repository developer guide for the
          signature format.
        </p>
      </Card>
    </>
  );
}
