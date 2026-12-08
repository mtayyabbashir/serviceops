import { AccessRequired, Badge, Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { BillingForm } from './BillingForm';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ownerSchema, money, local, cycles } from '@/modules/billing/schema';
import { humanize } from '@/lib/format';

/** `profileHref` only from inside the workspace: a suspended business's profile page redirects back to billing. */
export async function OwnerBilling({ slug, profileHref }: { slug: string; profileHref?: string }) {
  const db = await createSupabaseServerClient();
  const { data, error } = await db.rpc('saas_owner_view', { p_slug: slug });
  if (error)
    return (
      <AccessRequired
        title="Your subscription"
        reason="Billing is available to business administrators with two-step verification on their account. Set it up from your profile, then sign in again to see your plan and invoices."
        profileHref={profileHref}
      />
    );
  const result = ownerSchema.safeParse(data);
  if (!result.success) throw new Error('Invalid billing response');
  const d = result.data;
  const s = d.subscription;
  return (
    <>
      <PageHead title="Your subscription" subtitle={d.business} />
      {!d.managed || !s ? (
        <Card title="Unmanaged subscription">
          <p>
            Your business has not yet been enrolled in managed billing. Contact ServiceOps to discuss plans.
          </p>
        </Card>
      ) : (
        <>
          <div className="grid four">
            <Stat label="Current plan" value={s.snapshot.name} />
            <Stat label="Status" value={<Badge status={s.state} />} />
            <Stat
              label="Price per term"
              value={money(s.cycle === 'annual' ? s.snapshot.annual_paisa : s.snapshot.monthly_paisa)}
            />
            <Stat label="Term ends" value={local(s.period_end)} />
          </div>
          <div className="section-gap" />
          <Card title="Usage and entitlements">
            <DataTable columns={['Resource', 'Used', 'Limit']} rowCount={4}>
              {[
                { name: 'Branches', used: d.usage.branches, cap: s.snapshot.branch_limit },
                { name: 'Members', used: d.usage.members, cap: s.snapshot.member_limit },
                { name: 'Staff profiles', used: d.usage.staff, cap: s.snapshot.staff_limit },
                {
                  name: 'Bookings this calendar month (PKT)',
                  used: d.usage.bookings,
                  cap: s.snapshot.monthly_booking_limit,
                },
              ].map((r) => (
                <tr key={r.name}>
                  <td>{r.name}</td>
                  <td>{r.used}</td>
                  <td>{r.cap}</td>
                </tr>
              ))}
            </DataTable>
            <p>
              Optional modules: {s.snapshot.features.join(', ') || 'None'}. Core modules remain available
              subject to permissions.
            </p>
            <p>
              Grace period ends {local(s.grace_until)}. {s.cancel_at_end ? 'Renewal cancelled.' : ''}
            </p>
          </Card>
          <div className="section-gap" />
          <Card
            title="Request a plan change"
            subtitle="Changes take effect only when a new term invoice is settled. No automatic charge."
          >
            <p>
              Requested: {s.requested_plan ?? 'None'} {s.requested_cycle ?? ''}
            </p>
            {!s.cancel_at_end && s.state !== 'cancelled' ? (
              <BillingForm op="request_change" label="Request next plan" fixed={{ slug, version: s.version }}>
                <label>
                  Plan
                  <select name="plan" className="input" required>
                    {d.plans.map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.name} — {money(p.monthly_paisa)}/month or {money(p.annual_paisa)}/year
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Cycle
                  <select name="cycle" className="input">
                    {cycles.map((c) => (
                      <option key={c} value={c}>
                        {humanize(c)}
                      </option>
                    ))}
                  </select>
                </label>
              </BillingForm>
            ) : null}
          </Card>
          <div className="section-gap" />
          <Card
            title="Subscription invoices"
            subtitle="Contact ServiceOps for settlement instructions. An invoice is paid only after verified funds are recorded."
          >
            <DataTable
              columns={['Invoice', 'Plan / cycle', 'Amount', 'Due (PKT)', 'Status']}
              rowCount={d.invoices.length}
            >
              {d.invoices.map((i) => (
                <tr key={i.id}>
                  <td>{i.id.slice(0, 8)}</td>
                  <td>
                    {i.plan_code} / {i.cycle}
                  </td>
                  <td>{money(i.amount_paisa)}</td>
                  <td>{local(i.due_at)}</td>
                  <td>
                    <Badge status={i.status} />
                  </td>
                </tr>
              ))}
            </DataTable>
          </Card>
        </>
      )}
    </>
  );
}
