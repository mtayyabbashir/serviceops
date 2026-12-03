import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { PortalForm } from '@/components/portal/PortalForm';
import { reviewCheckout } from '@/modules/portal/checkout-actions';
import { Card, DataTable, PageHead } from '@/components/ui/primitives';
import { money } from '@/modules/portal/service';

export default async function CheckoutReviewPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  const w = await requireWorkspace(tenant, '/app/' + tenant + '/portal/checkout');
  if (!w.permissions.has('payment.record')) return <PageHead title="No access" />;
  const db = await createSupabaseServerClient();
  const { data, error } = await db
    .from('portal_checkout_requests')
    .select('*')
    .eq('tenant_id', w.tenant.id)
    .eq('status', 'pending')
    .order('created_at')
    .limit(100);
  if (error) throw new Error('Unable to load checkout review queue');
  const action = reviewCheckout.bind(null, tenant);
  return (
    <>
      <PageHead
        title="Customer payment reconciliation"
        subtitle="Only record independently verified funds. A customer reference alone is not proof of payment."
      />
      <Card title="Pending requests">
        <DataTable
          columns={['Request / customer', 'Amount', 'Customer reference', 'Review']}
          rowCount={data?.length ?? 0}
        >
          {(data ?? []).map((r) => (
            <tr key={r.id}>
              <td>
                {r.kind}
                <p>{r.customer_id}</p>
                <small>{r.target_id}</small>
              </td>
              <td>{money(r.amount_paisa)}</td>
              <td>
                {r.method}: {r.customer_reference}
              </td>
              <td>
                <PortalForm action={action} label="Record verified settlement">
                  <input type="hidden" name="op" value="fulfill" />
                  <input type="hidden" name="id" value={r.id} />
                  <label>
                    Verified settlement reference
                    <input
                      name="verifiedReference"
                      className="input"
                      required
                      minLength={3}
                      maxLength={120}
                    />
                  </label>
                  <label>
                    <input type="checkbox" name="confirmed" required /> Independently verified actual received
                    amount and unique receipt.
                  </label>
                </PortalForm>
                <PortalForm action={action} label="Reject request">
                  <input type="hidden" name="op" value="reject" />
                  <input type="hidden" name="id" value={r.id} />
                </PortalForm>
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
    </>
  );
}
