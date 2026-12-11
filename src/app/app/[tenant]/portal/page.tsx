import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { portalAdmin } from '@/modules/portal/actions';
import { PortalForm } from '@/components/portal/PortalForm';
import { Card, DataTable, PageHead } from '@/components/ui/primitives';
import { holdsBusinessWide } from '@/modules/settings/repository';

export default async function PortalAdminPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  const w = await requireWorkspace(tenant, '/app/' + tenant + '/portal');
  if (!w.permissions.has('customer.update'))
    return <PageHead title="No access" subtitle="Customer portal settings" />;
  const db = await createSupabaseServerClient();
  const [settings, requests] = await Promise.all([
    db.from('portal_settings').select('*').eq('tenant_id', w.tenant.id).maybeSingle(),
    db
      .from('portal_link_requests')
      .select('*')
      .eq('tenant_id', w.tenant.id)
      .eq('status', 'pending')
      .order('created_at')
      .limit(100),
  ]);
  if (settings.error || requests.error) throw new Error('Unable to load portal settings');
  // Hint only; portal_admin requires settings.manage held business-wide (SEC-DB-01).
  const canSwitch =
    w.permissions.has('settings.manage') && (await holdsBusinessWide(w.tenant.id, 'settings.manage'));
  const action = portalAdmin.bind(null, tenant);
  return (
    <>
      <PageHead
        title="Customer portal settings"
        subtitle="Enable self-service and review existing-customer identity links"
      />
      <Card title="Portal access">
        <p>
          <a className="btn" href={'/app/' + tenant + '/portal/checkout'}>
            Customer payment reconciliation
          </a>
        </p>
        <p>
          Customer portal: <a href={'/portal/' + tenant}>{'/portal/' + tenant}</a>
        </p>
        {canSwitch ? (
          <PortalForm action={action} label="Save settings">
            <input type="hidden" name="op" value="settings" />
            <label>
              <input name="enabled" type="checkbox" defaultChecked={settings.data?.enabled ?? false} />
              Enable customer self-service
            </label>
          </PortalForm>
        ) : (
          <p>
            Customer self-service is {settings.data?.enabled ? 'switched on' : 'switched off'}. Only someone
            who manages business-wide settings can change this.
          </p>
        )}
        <p>
          New customers can create an account only when online sign-up is switched on for ServiceOps and email
          delivery is working. Ask ServiceOps support if customers can’t sign up.
        </p>
      </Card>
      <div className="section-gap" />
      <Card
        title="Identity review queue"
        subtitle="Verify identity using an independent business process. Approval requires matching current customer email and phone, and MFA."
      >
        <DataTable
          columns={['Requested identity', 'Email', 'Phone', 'Review']}
          rowCount={requests.data?.length ?? 0}
        >
          {(requests.data ?? []).map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              <td>{r.email}</td>
              <td>{r.phone}</td>
              <td>
                <PortalForm action={action} label="Approve link">
                  <input type="hidden" name="op" value="approve" />
                  <input type="hidden" name="requestId" value={r.id} />
                  <label>
                    Verified customer record UUID
                    <input name="customerId" className="input" required />
                  </label>
                  <label>
                    <input type="checkbox" name="verified" required /> Independently verified this
                    customer&apos;s identity
                  </label>
                </PortalForm>
                <PortalForm action={action} label="Reject request">
                  <input type="hidden" name="op" value="reject" />
                  <input type="hidden" name="requestId" value={r.id} />
                </PortalForm>
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
    </>
  );
}
