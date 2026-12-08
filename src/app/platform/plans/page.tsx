import { Badge, Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { BillingForm } from '@/components/billing/BillingForm';
import { requirePlatformAdmin } from '@/modules/platform/context';
import { loadDirectory } from '@/modules/platform/directory';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { cycles, features, methods, planCodes, summarySchema, money, local } from '@/modules/billing/schema';
import type { Database } from '@/lib/supabase/database.types';
import { humanize } from '@/lib/format';
import { paisaToRupeesInput } from '@/modules/catalog/money';

type Plan = Database['public']['Tables']['saas_plans']['Row'];
function PlanFields({ code, plan }: { code: string; plan?: Plan }) {
  return (
    <>
      <input type="hidden" name="code" value={code} />
      <label>
        Name
        <input name="name" className="input" required defaultValue={plan?.name ?? code} maxLength={100} />
      </label>
      <label>
        Monthly price (PKR)
        <input
          name="monthlyRupees"
          type="number"
          className="input"
          required
          min={0.01}
          max={10000000}
          step={0.01}
          defaultValue={paisaToRupeesInput(plan?.monthly_paisa)}
        />
      </label>
      <label>
        Annual price (PKR)
        <input
          name="annualRupees"
          type="number"
          className="input"
          required
          min={0.01}
          max={120000000}
          step={0.01}
          defaultValue={paisaToRupeesInput(plan?.annual_paisa)}
        />
      </label>
      <label>
        Active branches
        <input
          name="branchLimit"
          type="number"
          className="input"
          required
          min={1}
          max={1000}
          defaultValue={plan?.branch_limit ?? 1}
        />
      </label>
      <label>
        Active members
        <input
          name="memberLimit"
          type="number"
          className="input"
          required
          min={1}
          max={10000}
          defaultValue={plan?.member_limit ?? 5}
        />
      </label>
      <label>
        Active staff profiles
        <input
          name="staffLimit"
          type="number"
          className="input"
          required
          min={1}
          max={10000}
          defaultValue={plan?.staff_limit ?? 5}
        />
      </label>
      <label>
        Monthly bookings
        <input
          name="bookingLimit"
          type="number"
          className="input"
          required
          min={1}
          max={1000000}
          defaultValue={plan?.monthly_booking_limit ?? 500}
        />
      </label>
      {features.map((f) => (
        <label key={f}>
          <input
            type="checkbox"
            name="features"
            value={f}
            defaultChecked={plan?.features.includes(f) ?? false}
          />
          {f}
        </label>
      ))}
      <label>
        <input type="checkbox" name="active" defaultChecked={plan?.active ?? false} /> Available for new
        subscriptions and renewals
      </label>
    </>
  );
}
function PlanSelect({ plans, optional = false }: { plans: Plan[]; optional?: boolean }) {
  return (
    <>
      <label>
        Plan
        <select name="plan" className="input" required={!optional}>
          {optional ? (
            <option value="">Requested or current plan</option>
          ) : (
            <option value="">Choose plan</option>
          )}
          {plans
            .filter((p) => p.active)
            .map((p) => (
              <option key={p.code} value={p.code}>
                {p.name}
              </option>
            ))}
        </select>
      </label>
      <label>
        Cycle
        <select name="cycle" className="input">
          {optional ? <option value="">Requested or current cycle</option> : null}
          {cycles.map((c) => (
            <option key={c} value={c}>
              {humanize(c)}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
export default async function PlatformBilling({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; tenant?: string }>;
}) {
  await requirePlatformAdmin('/platform/plans');
  const db = await createSupabaseServerClient();
  const q = await searchParams;
  const page = /^\d{1,5}$/.test(q.page ?? '') ? Math.max(1, Number(q.page)) : 1;
  const [directory, plans, subs, summary] = await Promise.all([
    loadDirectory(),
    db.from('saas_plans').select('*').order('code'),
    db
      .from('saas_subscriptions')
      .select('*', { count: 'exact' })
      .order('updated_at', { ascending: false })
      .order('tenant_id')
      .range((page - 1) * 30, page * 30 - 1),
    db.rpc('saas_platform_summary'),
  ]);
  if (plans.error || subs.error || summary.error) throw new Error('Unable to load billing');
  const metrics = summarySchema.parse(summary.data);
  const planList = plans.data ?? [];
  const rows = subs.data ?? [];
  const selected = rows.find((s) => s.tenant_id === q.tenant);
  const invoices = selected
    ? await db
        .from('saas_invoices')
        .select('*')
        .eq('tenant_id', selected.tenant_id)
        .order('issued_at', { ascending: false })
        .limit(100)
    : null;
  if (invoices?.error) throw new Error('Unable to load subscription invoices');
  const name = (id: string) => directory.find((t) => t.id === id)?.name ?? id;
  return (
    <>
      <PageHead
        eyebrow="SAAS ADMIN CONSOLE"
        title="Subscriptions & plans"
        subtitle="Separate SaaS commercial ledger. No automatic external charging."
      />
      <div className="grid four">
        <Stat label="Managed businesses" value={metrics.managed} />
        <Stat
          label="Monthly recurring revenue"
          value={money(metrics.mrr_paisa)}
          detail="Normalized active subscriptions"
        />
        <Stat label="Outstanding invoices" value={money(metrics.outstanding_paisa)} />
        <Stat label="Verified collections" value={money(metrics.collected_paisa)} />
        <Stat label="Trials" value={metrics.trials} />
        <Stat label="Past due" value={metrics.past_due} />
      </div>
      <div className="section-gap" />
      <Card
        title="Pricing plans"
        subtitle="Prices are in rupees. Changes apply to new invoices; customers keep the price of a term they have already paid for."
      >
        {planCodes.map((code) => {
          const p = planList.find((x) => x.code === code);
          return (
            <details key={code}>
              <summary>
                {p?.name ?? code} — {p ? money(p.monthly_paisa) + ' / month' : 'Not configured'}{' '}
                {p ? <Badge status={p.active ? 'active' : 'disabled'} /> : null}
              </summary>
              <BillingForm
                key={code + ':' + (p?.version ?? 0)}
                op="plan_save"
                label="Save plan"
                fixed={{ version: p?.version ?? 0 }}
              >
                <PlanFields code={code} plan={p} />
              </BillingForm>
            </details>
          );
        })}
      </Card>
      <div className="section-gap" />
      <Card
        title="Enroll trial business"
        subtitle="Only explicitly selected unmanaged trial businesses can be enrolled. Existing active businesses remain unchanged."
      >
        <BillingForm op="enroll" label="Start managed trial">
          <label>
            Business
            <select name="tenantId" required className="input">
              <option value="">Select a trial business</option>
              {directory
                .filter((t) => t.status === 'trial')
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </select>
          </label>
          <PlanSelect plans={planList} />
          <label>
            Trial days
            <input
              name="trialDays"
              className="input"
              type="number"
              min={1}
              max={90}
              defaultValue={14}
              required
            />
          </label>
        </BillingForm>
      </Card>
      <div className="section-gap" />
      <Card title="Managed subscriptions">
        <DataTable
          columns={['Business', 'Plan / cycle', 'Billing state', 'Period ends (PKT)', 'Requested change']}
          rowCount={rows.length}
        >
          {rows.map((s) => (
            <tr key={s.tenant_id}>
              <td>
                <a href={'?page=' + page + '&tenant=' + s.tenant_id}>{name(s.tenant_id)}</a>
              </td>
              <td>
                {s.plan_code} / {s.cycle}
              </td>
              <td>
                <Badge status={s.state} />
                {s.cancel_at_end ? ' · Cancels at term end' : ''}
              </td>
              <td>{local(s.period_end)}</td>
              <td>
                {s.requested_plan ?? '—'} {s.requested_cycle ?? ''}
              </td>
            </tr>
          ))}
        </DataTable>
        <p>
          Page {page} · {subs.count ?? 0} subscriptions
        </p>
        {page > 1 ? (
          <a className="btn" href={'?page=' + (page - 1)}>
            Previous
          </a>
        ) : null}
        {page * 30 < (subs.count ?? 0) ? (
          <a className="btn" href={'?page=' + (page + 1)}>
            Next
          </a>
        ) : null}
      </Card>
      {selected ? (
        <>
          <div className="section-gap" />
          <Card title={name(selected.tenant_id)} subtitle={selected.state + ' · ' + selected.cycle}>
            <p>
              Period ends {local(selected.period_end)}; grace until {local(selected.grace_until)}.
            </p>
            {selected.state !== 'cancelled' &&
            !selected.cancel_at_end &&
            !invoices?.data?.some((i) => i.status === 'open') ? (
              <BillingForm
                op="issue"
                label="Issue subscription invoice"
                fixed={{ tenantId: selected.tenant_id, version: selected.version }}
              >
                <PlanSelect plans={planList} optional />
              </BillingForm>
            ) : null}
            {selected.state !== 'cancelled' ? (
              <BillingForm
                op={selected.cancel_at_end ? 'resume_renewal' : 'cancel_at_end'}
                label={selected.cancel_at_end ? 'Resume renewal' : 'Cancel at period end'}
                fixed={{ tenantId: selected.tenant_id, version: selected.version }}
              />
            ) : null}
            <BillingForm
              op="suspend"
              label="Manually suspend business"
              fixed={{ tenantId: selected.tenant_id, version: selected.version }}
            >
              <label>
                Reason
                <input name="reason" className="input" required minLength={5} maxLength={250} />
              </label>
            </BillingForm>
            <BillingForm
              op="reactivate"
              label="Reactivate current subscription"
              fixed={{ tenantId: selected.tenant_id, version: selected.version }}
            >
              <label>
                Reason
                <input name="reason" className="input" required minLength={5} maxLength={250} />
              </label>
            </BillingForm>
            <h3>Subscription invoices</h3>
            <DataTable
              columns={['Invoice', 'Amount', 'Status', 'Due date', 'Settlement']}
              rowCount={invoices?.data?.length ?? 0}
            >
              {(invoices?.data ?? []).map((i) => (
                <tr key={i.id}>
                  <td>
                    {i.id.slice(0, 8)}
                    <p>
                      {i.plan_code} / {i.cycle}
                    </p>
                  </td>
                  <td>{money(i.amount_paisa)}</td>
                  <td>
                    <Badge status={i.status} />
                  </td>
                  <td>{local(i.due_at)}</td>
                  <td>
                    {i.status === 'open' ? (
                      <>
                        <BillingForm
                          op="settle"
                          label="Record verified full payment"
                          fixed={{
                            tenantId: selected.tenant_id,
                            version: selected.version,
                            invoiceId: i.id,
                            amountPaisa: i.amount_paisa,
                          }}
                        >
                          <label>
                            Method
                            <select name="method" className="input">
                              {methods.map((m) => (
                                <option key={m} value={m}>
                                  {humanize(m)}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            Unique verified reference
                            <input
                              name="reference"
                              className="input"
                              required
                              minLength={3}
                              maxLength={120}
                            />
                          </label>
                          <label>
                            <input type="checkbox" name="confirmed" required /> Independently verified actual
                            receipt of {money(i.amount_paisa)}.
                          </label>
                        </BillingForm>
                        <BillingForm
                          op="void"
                          label="Void unpaid invoice"
                          fixed={{ tenantId: selected.tenant_id, version: selected.version, invoiceId: i.id }}
                        />
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </DataTable>
          </Card>
        </>
      ) : null}
    </>
  );
}
