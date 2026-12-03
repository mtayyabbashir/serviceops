import { Badge, Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { PackageForm } from '@/components/packages/PackageForm';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/modules/tenancy/context';
import type { Database } from '@/lib/supabase/database.types';

type Plan = Database['public']['Tables']['package_plans']['Row'];
type Service = { id: string; name: string };
const money = (paisa: number) =>
  new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR' }).format(paisa / 100);

function PlanFields({ services, plan }: { services: Service[]; plan?: Plan }) {
  return (
    <div className="form-grid">
      <label>
        Name
        <input className="input" name="name" required maxLength={120} defaultValue={plan?.name} />
      </label>
      <label>
        Type
        <select className="input" name="kind" defaultValue={plan?.kind ?? 'package'}>
          <option value="package">Session package</option>
          <option value="membership">Fixed-term membership</option>
        </select>
      </label>
      <fieldset className="full">
        <legend>Eligible services (one session per appointment)</legend>
        {services.map((s) => (
          <label key={s.id}>
            <input
              type="checkbox"
              name="serviceIds"
              value={s.id}
              defaultChecked={plan?.service_ids.includes(s.id)}
            />{' '}
            {s.name}
          </label>
        ))}
      </fieldset>
      <label>
        Included sessions
        <input
          className="input"
          name="sessions"
          type="number"
          min="1"
          max="10000"
          step="1"
          defaultValue={plan?.sessions ?? 10}
          required
        />
      </label>
      <label>
        Validity (days)
        <input
          className="input"
          name="days"
          type="number"
          min="1"
          max="3660"
          step="1"
          defaultValue={plan?.validity_days ?? 30}
          required
        />
      </label>
      <label>
        Prepaid price (PKR)
        <input
          className="input"
          name="price"
          type="number"
          min="0"
          max="10000000"
          step="0.01"
          defaultValue={plan ? (plan.price_paisa / 100).toFixed(2) : undefined}
          required
        />
      </label>
    </div>
  );
}

function SaleFields({ plans }: { plans: Plan[] }) {
  return (
    <>
      <label>
        Plan
        <select name="plan" className="input" required>
          {plans.map((p) => (
            <option key={p.id} value={p.id + ':' + p.version}>
              {p.name} — {p.sessions} sessions / {p.validity_days} days — {money(p.price_paisa)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Payment method
        <select className="input" name="method">
          {['cash', 'bank_transfer', 'card', 'jazzcash', 'easypaisa', 'other'].map((m) => (
            <option key={m} value={m}>
              {m.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
      </label>
      <label>
        Payment reference
        <input className="input" name="reference" maxLength={120} />
      </label>
      <label>
        <input name="confirmed" type="checkbox" required /> Full amount received manually; activate
        entitlement.
      </label>
    </>
  );
}

export default async function PackagesPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ branch?: string; page?: string }>;
}) {
  const { tenant } = await params;
  const query = await searchParams;
  const w = await requireWorkspace(tenant, `/app/${tenant}/packages`);
  const manage = w.permissions.has('package.manage');
  const sell = w.permissions.has('package.sell') && w.permissions.has('payment.record');
  if (!manage && !w.permissions.has('package.sell'))
    return <PageHead title="No access" subtitle="Packages & memberships" />;
  const db = await createSupabaseServerClient();
  const id = w.tenant.id;
  const page = /^\d{1,5}$/.test(query.page ?? '') ? Math.max(1, Number(query.page)) : 1;
  const [plans, purchases, services, customers, branches, summary, uses, sellScope, paymentScope] =
    await Promise.all([
      db.from('package_plans').select('*', { count: 'exact' }).eq('tenant_id', id).order('name'),
      db
        .from('package_purchases')
        .select('*', { count: 'exact' })
        .eq('tenant_id', id)
        .order('created_at', { ascending: false })
        .order('id')
        .range((page - 1) * 50, page * 50 - 1),
      db.from('services').select('id,name').eq('tenant_id', id).eq('status', 'active').order('name'),
      db
        .from('customers')
        .select('id,full_name')
        .eq('tenant_id', id)
        .eq('status', 'active')
        .order('full_name'),
      db.from('branches').select('id,name').eq('tenant_id', id).eq('status', 'active').order('name'),
      db.rpc('package_summary', { p_tenant_id: id }),
      db
        .from('package_uses')
        .select('*')
        .eq('tenant_id', id)
        .order('created_at', { ascending: false })
        .limit(100),
      db.rpc('my_branch_scope', { p_tenant_id: id, p_permission: 'package.sell' }),
      db.rpc('my_branch_scope', { p_tenant_id: id, p_permission: 'payment.record' }),
    ]);
  if (
    [plans, purchases, services, customers, branches, summary, uses, sellScope, paymentScope].some(
      (r) => r.error,
    )
  )
    throw new Error('Could not load package records');
  const scope = sellScope.data?.[0];
  const pay = paymentScope.data?.[0];
  const eligibleBranches = (branches.data ?? []).filter(
    (b) =>
      sell &&
      (scope?.organization_wide || scope?.branch_ids.includes(b.id)) &&
      (pay?.organization_wide || pay?.branch_ids.includes(b.id)),
  );
  const selected = eligibleBranches.find((b) => b.id === query.branch) ?? eligibleBranches[0];
  const appts = selected
    ? await db
        .from('appointments')
        .select('id,customer_id,service_id,starts_at,status')
        .eq('tenant_id', id)
        .eq('branch_id', selected.id)
        .in('status', ['confirmed', 'checked_in', 'in_service'])
        .order('starts_at')
        .limit(500)
    : null;
  if (appts?.error) throw new Error('Could not load appointments');
  const activePlans = (plans.data ?? []).filter((p) => p.active);
  const rows = purchases.data ?? [];
  const names = new Map((customers.data ?? []).map((c) => [c.id, c.full_name]));
  const serviceNames = new Map((services.data ?? []).map((s) => [s.id, s.name]));
  const branchNames = new Map((branches.data ?? []).map((b) => [b.id, b.name]));
  const totals = summary.data?.[0];
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  return (
    <>
      <PageHead
        title="Packages & memberships"
        subtitle="Prepaid service bundles, fixed-term memberships and session usage."
      />
      <div className="grid four">
        <Stat label="Active purchases" value={totals?.active_purchases ?? 0} />
        <Stat label="Sessions used" value={totals?.used_sessions ?? 0} />
        <Stat label="Gross package collections" value={money(totals?.gross_paisa ?? 0)} />
        <Stat
          label="Net package collections"
          value={money((totals?.gross_paisa ?? 0) - (totals?.refunded_paisa ?? 0))}
          detail="Less recorded refunds"
        />
      </div>
      <div className="section-gap" />
      <Card
        title="Package catalogue"
        subtitle="Changes apply to future purchases; existing customers retain their purchased terms."
      >
        {manage && (services.data?.length ?? 0) > 0 ? (
          <PackageForm tenant={tenant} op="create" label="Create plan">
            <PlanFields services={services.data ?? []} />
          </PackageForm>
        ) : null}
        {plans.count !== plans.data?.length ? (
          <p role="alert">Catalogue exceeds display limit; results are incomplete.</p>
        ) : null}
        <DataTable
          columns={['Plan', 'Type', 'Sessions', 'Validity', 'Price', 'Services', 'Status', 'Actions']}
          rowCount={plans.data?.length ?? 0}
        >
          {(plans.data ?? []).map((p) => (
            <tr key={p.id}>
              <td>{p.name}</td>
              <td>{p.kind}</td>
              <td>{p.sessions}</td>
              <td>{p.validity_days} days</td>
              <td>{money(p.price_paisa)}</td>
              <td>{p.service_ids.map((s) => serviceNames.get(s) ?? 'Service').join(', ')}</td>
              <td>
                <Badge status={p.active ? 'active' : 'archived'} />
              </td>
              <td>
                {manage && p.active ? (
                  <details>
                    <summary>Manage plan</summary>
                    <PackageForm
                      key={p.id + ':' + p.version}
                      tenant={tenant}
                      op="edit"
                      label="Save plan"
                      fixed={{ planId: p.id, version: p.version }}
                    >
                      <PlanFields services={services.data ?? []} plan={p} />
                    </PackageForm>
                    <PackageForm
                      tenant={tenant}
                      op="archive"
                      label="Archive plan"
                      fixed={{ planId: p.id, version: p.version }}
                    />
                  </details>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card
        title="Sell prepaid package"
        subtitle="Record money received; this does not charge a payment card."
      >
        {selected && activePlans.length > 0 && (customers.data?.length ?? 0) > 0 ? (
          <>
            <form method="get" className="toolbar">
              <label>
                Sales / appointment branch
                <select name="branch" className="input" defaultValue={selected.id}>
                  {eligibleBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn" type="submit">
                Select branch
              </button>
            </form>
            <PackageForm
              key={selected.id}
              tenant={tenant}
              op="sell"
              label="Record prepaid sale"
              fixed={{ branchId: selected.id }}
            >
              <label>
                Customer
                <select className="input" name="customerId" required>
                  {(customers.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name}
                    </option>
                  ))}
                </select>
              </label>
              <SaleFields plans={activePlans} />
            </PackageForm>
          </>
        ) : (
          <p>Requires a sales/payment-enabled branch, active plan and active customer.</p>
        )}
      </Card>
      <div className="section-gap" />
      <Card
        title="Customer purchases"
        subtitle="Reserve against an unpaid appointment. Completion consumes the session; cancellation releases it."
      >
        <DataTable
          columns={['Customer', 'Plan / branch', 'Validity', 'Remaining', 'Paid', 'Status', 'Actions']}
          rowCount={rows.length}
        >
          {rows.map((p) => {
            const status =
              p.status === 'active' && p.expires_on < today
                ? 'expired'
                : p.status === 'active' && p.starts_on > today
                  ? 'upcoming'
                  : p.status;
            const canSell = eligibleBranches.some((b) => b.id === p.branch_id);
            const appointments = (appts?.data ?? []).filter(
              (a) =>
                p.branch_id === selected?.id &&
                a.customer_id === p.customer_id &&
                p.service_ids.includes(a.service_id),
            );
            const renewal = activePlans.filter((a) => a.id === p.plan_id && a.kind === 'membership');
            const fixed = { purchaseId: p.id };
            return (
              <tr key={p.id}>
                <td>{names.get(p.customer_id) ?? p.customer_id}</td>
                <td>
                  {p.plan_name}
                  <br />
                  {branchNames.get(p.branch_id) ?? 'Branch'}
                </td>
                <td>
                  {p.starts_on} – {p.expires_on}
                </td>
                <td>
                  {p.sessions_remaining}/{p.sessions_total}
                </td>
                <td>{money(p.price_paisa)}</td>
                <td>
                  <Badge status={status} />
                </td>
                <td>
                  <details>
                    <summary>Manage purchase</summary>
                    {canSell &&
                    p.status === 'active' &&
                    p.sessions_remaining > 0 &&
                    appointments.length > 0 ? (
                      <PackageForm tenant={tenant} op="reserve" label="Reserve session" fixed={fixed}>
                        <label>
                          Appointment
                          <select className="input" name="appointmentId" required>
                            {appointments.map((a) => (
                              <option key={a.id} value={a.id}>
                                {serviceNames.get(a.service_id) ?? 'Service'} —{' '}
                                {new Date(a.starts_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}
                              </option>
                            ))}
                          </select>
                        </label>
                      </PackageForm>
                    ) : null}
                    {canSell && p.kind === 'membership' && p.status === 'active' && renewal.length > 0 ? (
                      <PackageForm
                        tenant={tenant}
                        op="renew"
                        label="Record renewal"
                        fixed={{ ...fixed, customerId: p.customer_id, branchId: p.branch_id }}
                      >
                        <SaleFields plans={renewal} />
                      </PackageForm>
                    ) : null}
                    {manage && p.status === 'active' ? (
                      <PackageForm tenant={tenant} op="suspend" label="Suspend" fixed={fixed} />
                    ) : null}
                    {manage && p.status === 'suspended' ? (
                      <PackageForm tenant={tenant} op="resume" label="Resume" fixed={fixed} />
                    ) : null}
                    {manage && ['active', 'suspended'].includes(p.status) ? (
                      <PackageForm tenant={tenant} op="cancel" label="Cancel without refund" fixed={fixed} />
                    ) : null}
                    {manage &&
                    w.permissions.has('payment.refund') &&
                    p.status !== 'refunded' &&
                    p.sessions_remaining === p.sessions_total ? (
                      <PackageForm tenant={tenant} op="refund" label="Record full refund" fixed={fixed}>
                        <label>
                          Reason
                          <input className="input" name="reason" minLength={3} maxLength={250} required />
                        </label>
                        <label>
                          <input type="checkbox" name="confirmed" required /> Funds returned manually.
                        </label>
                      </PackageForm>
                    ) : null}
                  </details>
                </td>
              </tr>
            );
          })}
        </DataTable>
        <p>
          Page {page} · {purchases.count ?? 0} purchases
        </p>
        {page > 1 ? (
          <a className="btn" href={`?page=${page - 1}&branch=${selected?.id ?? ''}`}>
            Previous
          </a>
        ) : null}
        {page * 50 < (purchases.count ?? 0) ? (
          <a className="btn" href={`?page=${page + 1}&branch=${selected?.id ?? ''}`}>
            Next
          </a>
        ) : null}
      </Card>
      <div className="section-gap" />
      <Card
        title="Recent session usage"
        subtitle="Latest 100 visible reservation, consumption and release records."
      >
        <DataTable
          columns={['Purchase', 'Appointment', 'Status', 'Reserved date', 'Finished date']}
          rowCount={uses.data?.length ?? 0}
        >
          {(uses.data ?? []).map((u) => (
            <tr key={u.id}>
              <td>{u.purchase_id}</td>
              <td>{u.appointment_id}</td>
              <td>
                <Badge status={u.status} />
              </td>
              <td>{new Date(u.created_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}</td>
              <td>
                {u.finished_at
                  ? new Date(u.finished_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })
                  : '—'}
              </td>
            </tr>
          ))}
        </DataTable>
      </Card>
    </>
  );
}
