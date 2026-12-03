import { Badge, Card, DataTable, PageHead } from '@/components/ui/primitives';
import { IndustryForm } from '@/components/industry/IndustryForm';
import { checkLabel } from '@/modules/industry/schema';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { z } from 'zod';

export default async function ChecklistsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ appointment?: string; page?: string }>;
}) {
  const { tenant } = await params;
  const w = await requireWorkspace(tenant, '/app/' + tenant + '/appointment-checklist');
  if (!w.permissions.has('appointment.status.update') && !w.permissions.has('appointment.view'))
    return <PageHead title="Access denied" />;
  const db = await createSupabaseServerClient();
  const q = await searchParams;
  const page = /^\d{1,5}$/.test(q.page ?? '') ? Math.max(1, Number(q.page)) : 1;
  const id = z.uuid().safeParse(q.appointment);
  let query = db
    .from('industry_appointment_checks')
    .select('*,appointments!inner(status)', { count: 'exact' })
    .eq('tenant_id', w.tenant.id);
  if (id.success) query = query.eq('appointment_id', id.data);
  else query = query.is('completed_at', null).in('appointments.status', ['confirmed', 'checked_in']);
  const result = await query
    .order('appointment_id')
    .order('check_code')
    .range((page - 1) * 50, page * 50 - 1);
  if (result.error) throw new Error('Unable to load checklists');
  const checks = result.data ?? [];
  const ids = [...new Set(checks.map((c) => c.appointment_id))];
  const ap = ids.length
    ? await db
        .from('appointments')
        .select('id,status,starts_at,services(name),branches(name)')
        .eq('tenant_id', w.tenant.id)
        .in('id', ids)
    : null;
  if (ap?.error) throw new Error('Unable to load appointment information');
  const rows = ap?.data ?? [];
  const url = (n: number) =>
    '?' +
    new URLSearchParams({ page: String(n), ...(id.success ? { appointment: id.data } : {}) }).toString();
  return (
    <>
      <PageHead
        title="Appointment checklists"
        subtitle="Complete required operational checks before starting service."
        actions={
          <a className="btn" href={'/app/' + tenant + '/appointments'}>
            Back to appointments
          </a>
        }
      />
      <Card
        title={id.success ? 'Selected appointment' : 'Outstanding preparation checks'}
        subtitle="Checklists are preserved from the policy in effect when the booking was created. Only authorized staff can confirm a check."
      >
        {id.success ? (
          <p>
            <a href={'/app/' + tenant + '/appointment-checklist'}>View all outstanding checks</a>
          </p>
        ) : null}
        <DataTable columns={['Appointment', 'Check', 'Status', 'Action']} rowCount={checks.length}>
          {checks.map((c) => {
            const a = rows.find((x) => x.id === c.appointment_id);
            return (
              <tr key={c.appointment_id + ':' + c.check_code}>
                <td>
                  <a href={'?appointment=' + c.appointment_id}>{c.appointment_id.slice(0, 8)}</a>
                  <p>
                    {a?.services?.name ?? 'Service'} · {a?.branches?.name ?? 'Branch'}
                  </p>
                  <p>
                    {a?.starts_at
                      ? new Date(a.starts_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })
                      : ''}
                  </p>
                  <Badge status={a?.status} />
                </td>
                <td>{checkLabel(c.check_code)}</td>
                <td>
                  <Badge status={c.completed_at ? 'completed' : 'pending'} />
                  {c.completed_at ? (
                    <p>{new Date(c.completed_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}</p>
                  ) : null}
                </td>
                <td>
                  {w.permissions.has('appointment.status.update') &&
                  a &&
                  ['confirmed', 'checked_in'].includes(a.status) ? (
                    <IndustryForm
                      tenant={tenant}
                      op="check"
                      label={c.completed_at ? 'Undo confirmation' : 'Confirm completed'}
                      fixed={{
                        appointmentId: c.appointment_id,
                        checkCode: c.check_code,
                        done: !c.completed_at,
                        version: c.version,
                      }}
                    />
                  ) : (
                    <span>Read only</span>
                  )}
                </td>
              </tr>
            );
          })}
        </DataTable>
        <p>
          Page {page} · {result.count ?? 0} checks
        </p>
        {page > 1 ? (
          <a className="btn" href={url(page - 1)}>
            Previous
          </a>
        ) : null}
        {page * 50 < (result.count ?? 0) ? (
          <a className="btn" href={url(page + 1)}>
            Next
          </a>
        ) : null}
      </Card>
    </>
  );
}
