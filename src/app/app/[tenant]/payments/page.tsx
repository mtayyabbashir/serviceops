import { PageHead, Card, DataTable, Stat } from '@/components/ui/primitives';
import { RefundControl } from '@/components/payments/RefundControl';
import { CashCloseForm } from '@/components/payments/CashCloseForm';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/modules/tenancy/context';
import { businessDay, dayBounds, pkr, validDay, cashVariance } from '@/modules/payments/finance';

export default async function PaymentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ from?: string; to?: string; day?: string; page?: string }>;
}) {
  const { tenant } = await params;
  const query = await searchParams;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/payments`);
  const canView = workspace.permissions.has('finance.view');
  const canRefund = workspace.permissions.has('payment.refund');
  if (!canView)
    return (
      <PageHead
        title="Payments & invoices"
        subtitle="Financial history requires finance viewing permission. Record payments through Front desk."
      />
    );
  const db = await createSupabaseServerClient();
  const id = workspace.tenant.id;
  const today = businessDay();
  const day = query.day && validDay(query.day) && query.day <= today ? query.day : today;
  const from = query.from && validDay(query.from) ? query.from : today.slice(0, 8) + '01';
  const to = query.to && validDay(query.to) && query.to >= from ? query.to : from > today ? from : today;
  const page = /^\d{1,5}$/.test(query.page ?? '') ? Math.max(1, Number(query.page)) : 1;
  const [start] = dayBounds(from);
  const [, end] = dayBounds(to);
  const [summary, daily, ledger, branches, counts] = await Promise.all([
    db.rpc('finance_summary', { p_tenant_id: id, p_from: from, p_to: to }),
    db.rpc('finance_summary', { p_tenant_id: id, p_from: day, p_to: day }),
    db
      .from('finance_transactions')
      .select('*', { count: 'exact' })
      .eq('tenant_id', id)
      .gte('created_at', start)
      .lt('created_at', end)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range((page - 1) * 50, page * 50 - 1),
    db.from('branches').select('id,name').eq('tenant_id', id),
    db.from('cash_reconciliations').select('*').eq('tenant_id', id).eq('business_date', day),
  ]);
  if (summary.error || daily.error || ledger.error || branches.error || counts.error)
    throw new Error('Could not load financial records');
  const names = new Map((branches.data ?? []).map((b) => [b.id, b.name]));
  const totals = (summary.data ?? []).reduce(
    (a, r) => ({
      gross: a.gross + r.gross_paisa,
      refunds: a.refunds + r.refund_paisa,
      outstanding: a.outstanding + r.outstanding_paisa,
    }),
    { gross: 0, refunds: 0, outstanding: 0 },
  );
  const rows = ledger.data ?? [];
  const paymentIds = rows.filter((r) => r.kind === 'payment' && r.payment_id).map((r) => r.payment_id!);
  // Refund totals are calculated for every visible original payment, regardless of the report date.
  const remaining = new Map<string, number>();
  for (const paymentId of paymentIds) {
    const r = rows.find((t) => t.payment_id === paymentId && t.kind === 'payment');
    if (r) remaining.set(paymentId, r.amount_paisa ?? 0);
  }
  // Query each payment's reversals with an explicit cap; refuse to offer refund if results are truncated.
  if (canRefund && paymentIds.length) {
    const refunds = await db
      .from('payment_refunds')
      .select('payment_id,amount_paisa', { count: 'exact' })
      .eq('tenant_id', id)
      .in('payment_id', paymentIds);
    if (refunds.error || refunds.count !== refunds.data?.length) remaining.clear();
    else
      for (const r of refunds.data ?? [])
        remaining.set(r.payment_id, (remaining.get(r.payment_id) ?? 0) - r.amount_paisa);
  }
  const url = (n: number) => `?from=${from}&to=${to}&day=${day}&page=${n}`;
  return (
    <>
      <PageHead
        title="Payments & invoices"
        subtitle="Collections, reversals, cash counts and financial reporting (PKR)."
      />
      <form className="toolbar" method="get">
        <label>
          From <input className="input" name="from" type="date" defaultValue={from} required />
        </label>
        <label>
          To <input className="input" name="to" type="date" defaultValue={to} required />
        </label>
        <label>
          Cash date <input className="input" name="day" type="date" defaultValue={day} max={today} required />
        </label>
        <button className="btn primary" type="submit">
          Apply filters
        </button>
      </form>
      <div className="grid four">
        <Stat label="Gross collections" value={pkr(totals.gross)} />
        <Stat label="Refunds" value={pkr(totals.refunds)} />
        <Stat label="Net collections" value={pkr(totals.gross - totals.refunds)} />
        <Stat
          label="Outstanding now"
          value={pkr(totals.outstanding)}
          detail="All open balances, not date-filtered"
        />
      </div>
      <div className="section-gap" />
      <Card
        title="Branch financial report"
        subtitle="Collections and refunds by transaction date; outstanding is the current balance."
      >
        <DataTable
          columns={['Branch', 'Gross', 'Refunds', 'Net', 'Outstanding']}
          rowCount={summary.data?.length ?? 0}
        >
          {(summary.data ?? []).map((r) => (
            <tr key={r.branch_id}>
              <td>{names.get(r.branch_id) ?? r.branch_id}</td>
              <td>{pkr(r.gross_paisa)}</td>
              <td>{pkr(r.refund_paisa)}</td>
              <td>{pkr(r.gross_paisa - r.refund_paisa)}</td>
              <td>{pkr(r.outstanding_paisa)}</td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card title="Transaction history" subtitle="Manual payment and refund ledger.">
        <DataTable
          columns={[
            'Date (PKT)',
            'Branch',
            'Type',
            'Method',
            'Amount',
            'Reference / reason',
            'Recorded by',
            'Invoice',
            'Refund',
          ]}
          rowCount={rows.length}
        >
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{new Date(r.created_at ?? '').toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}</td>
              <td>{names.get(r.branch_id ?? '') ?? '—'}</td>
              <td>{r.kind}</td>
              <td>{r.method}</td>
              <td>{pkr((r.kind === 'refund' ? -1 : 1) * (r.amount_paisa ?? 0))}</td>
              <td>
                {r.reference ?? '—'} {r.reason ?? ''}
              </td>
              <td>{r.actor_id}</td>
              <td>
                <a className="text-link" href={`/app/${tenant}/payments/invoice/${r.invoice_id}`}>
                  View invoice
                </a>
              </td>
              <td>
                {canRefund &&
                r.kind === 'payment' &&
                r.payment_id &&
                (remaining.get(r.payment_id) ?? 0) > 0 ? (
                  <RefundControl
                    tenant={tenant}
                    paymentId={r.payment_id}
                    remaining={remaining.get(r.payment_id)!}
                  />
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
        </DataTable>
        <p>
          Page {page} · {ledger.count ?? 0} transactions
        </p>
        {page > 1 ? (
          <a className="btn" href={url(page - 1)}>
            Previous
          </a>
        ) : null}
        {page * 50 < (ledger.count ?? 0) ? (
          <a className="btn" href={url(page + 1)}>
            Next
          </a>
        ) : null}
      </Card>
      <div className="section-gap" />
      <Card
        title="Daily cash reconciliation"
        subtitle={`Cash activity on ${day} (Asia/Karachi). Close only after the day ends.`}
      >
        {(daily.data ?? []).map((r) => {
          const count = counts.data?.find((c) => c.branch_id === r.branch_id);
          return (
            <section key={r.branch_id}>
              <h4>{names.get(r.branch_id) ?? r.branch_id}</h4>
              <p>
                Cash received: {pkr(r.cash_in_paisa)} · Cash refunded: {pkr(r.cash_out_paisa)}
              </p>
              {count ? (
                <p>
                  Closed: opening {pkr(count.opening_paisa)} · Expected{' '}
                  {pkr(count.opening_paisa + count.received_paisa - count.refunded_paisa)} · Counted{' '}
                  {pkr(count.counted_paisa)} · Variance{' '}
                  {pkr(
                    cashVariance(
                      count.opening_paisa,
                      count.received_paisa,
                      count.refunded_paisa,
                      count.counted_paisa,
                    ),
                  )}{' '}
                  · {count.note}
                </p>
              ) : workspace.permissions.has('finance.manage') && day < today ? (
                <CashCloseForm
                  tenant={tenant}
                  branchId={r.branch_id}
                  day={day}
                  received={r.cash_in_paisa}
                  refunded={r.cash_out_paisa}
                />
              ) : (
                <p>Not closed</p>
              )}
            </section>
          );
        })}
        {!daily.data?.length ? <p>No visible branch financial records for this date.</p> : null}
      </Card>
    </>
  );
}
