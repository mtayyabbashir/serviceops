import { notFound } from 'next/navigation';
import { PrintInvoice } from '@/components/payments/PrintInvoice';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/modules/tenancy/context';
import { pkr } from '@/modules/payments/finance';
import { z } from 'zod';

export default async function InvoicePage({
  params,
}: {
  params: Promise<{ tenant: string; invoiceId: string }>;
}) {
  const { tenant, invoiceId } = await params;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/payments/invoice/${invoiceId}`);
  if (!workspace.permissions.has('finance.view') || !z.uuid().safeParse(invoiceId).success) notFound();
  const db = await createSupabaseServerClient();
  const id = workspace.tenant.id;
  // Verify the specific invoice is in a finance-visible branch, not merely visible through payment.record.
  const { data: scopes, error: scopeError } = await db.rpc('finance_summary', {
    p_tenant_id: id,
    p_from: '2000-01-01',
    p_to: '2000-01-01',
  });
  if (scopeError) throw new Error('Could not load invoice permissions');
  const { data: invoice, error } = await db
    .from('invoices')
    .select('*')
    .eq('tenant_id', id)
    .eq('id', invoiceId)
    .maybeSingle();
  if (error) throw new Error('Could not load invoice');
  if (!invoice || !scopes?.some((s) => s.branch_id === invoice.branch_id)) notFound();
  const [branch, customer, appointment, transactions] = await Promise.all([
    db
      .from('branches')
      .select('name,address,city,phone')
      .eq('tenant_id', id)
      .eq('id', invoice.branch_id)
      .maybeSingle(),
    db.from('customers').select('full_name').eq('tenant_id', id).eq('id', invoice.customer_id).maybeSingle(),
    db
      .from('appointments')
      .select('service_id,starts_at')
      .eq('tenant_id', id)
      .eq('id', invoice.appointment_id)
      .maybeSingle(),
    db
      .from('finance_transactions')
      .select('*', { count: 'exact' })
      .eq('tenant_id', id)
      .eq('invoice_id', invoiceId)
      .order('created_at'),
  ]);
  if (
    branch.error ||
    customer.error ||
    appointment.error ||
    transactions.error ||
    transactions.count !== transactions.data?.length
  )
    throw new Error('Could not load complete invoice');
  const service = appointment.data
    ? await db
        .from('services')
        .select('name')
        .eq('tenant_id', id)
        .eq('id', appointment.data.service_id)
        .maybeSingle()
    : null;
  if (service?.error) throw new Error('Could not load service');
  return (
    <article className="finance-invoice card">
      <div className="card-content">
        <div className="no-print head-btns">
          <a className="btn" href={`/app/${tenant}/payments`}>
            Back to payments
          </a>
          <PrintInvoice />
        </div>
        <h1>{workspace.tenant.name}</h1>
        <p>
          {branch.data?.name} · {branch.data?.address} {branch.data?.city}
        </p>
        <p>{branch.data?.phone}</p>
        <h2>Invoice</h2>
        <p>Invoice reference: {invoice.id}</p>
        <p>
          Issued: {new Date(invoice.created_at).toLocaleDateString('en-PK', { timeZone: 'Asia/Karachi' })}
        </p>
        <p>Customer: {customer.data?.full_name ?? 'Customer details restricted'}</p>
        <p>
          Appointment:{' '}
          {appointment.data
            ? new Date(appointment.data.starts_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })
            : invoice.appointment_id}
        </p>
        <table>
          <thead>
            <tr>
              <th>Service</th>
              <th>Amount (PKR)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{service?.data?.name ?? 'Appointment service'}</td>
              <td>{pkr(invoice.total_paisa)}</td>
            </tr>
          </tbody>
        </table>
        <h3>Payment history</h3>
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Type</th>
              <th>Method</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            {(transactions.data ?? []).map((t) => (
              <tr key={t.id}>
                <td>
                  {new Date(t.created_at ?? '').toLocaleDateString('en-PK', { timeZone: 'Asia/Karachi' })}
                </td>
                <td>{t.kind}</td>
                <td>{t.method}</td>
                <td>{pkr((t.kind === 'refund' ? -1 : 1) * (t.amount_paisa ?? 0))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Invoice total: <strong>{pkr(invoice.total_paisa)}</strong>
        </p>
        <p>
          Net paid: <strong>{pkr(invoice.paid_paisa)}</strong>
        </p>
        <p>
          Balance due: <strong>{pkr(invoice.total_paisa - invoice.paid_paisa)}</strong>
        </p>
        <p>Status: {invoice.status}</p>
        <small>Manual payment record; not a gateway settlement receipt or tax invoice.</small>
      </div>
    </article>
  );
}
