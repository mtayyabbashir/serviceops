import { Card, DataTable, PageHead } from '@/components/ui/primitives';
import { ImportForm, ExportForm, RetentionForm } from '@/components/data-management/DataForms';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export default async function DataManagement({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  const w = await requireWorkspace(tenant, '/app/' + tenant + '/data-management');
  if (!w.permissions.has('settings.manage')) return <PageHead title="Access denied" />;
  const db = await createSupabaseServerClient();
  const [runs, policy] = await Promise.all([
    db
      .from('data_import_runs')
      .select('id,row_count,created_at')
      .eq('tenant_id', w.tenant.id)
      .order('created_at', { ascending: false })
      .limit(100),
    db
      .from('data_retention_policies')
      .select('inactive_days,version')
      .eq('tenant_id', w.tenant.id)
      .maybeSingle(),
  ]);
  if (runs.error || policy.error) throw new Error('Unable to load data management');
  return (
    <>
      <PageHead title="Data management" subtitle="Validate, migrate and review your own business data." />
      {w.permissions.has('customer.create') && w.permissions.has('customer.view') ? (
        <Card title="Bulk customer import">
          <ImportForm tenant={tenant} />
        </Card>
      ) : null}
      <div className="section-gap" />
      {w.permissions.has('customer.export') ? (
        <Card title="Customer data export" subtitle="Sensitive CSV; store securely.">
          <ExportForm tenant={tenant} />
        </Card>
      ) : null}
      <div className="section-gap" />
      <Card
        title="Retention review"
        subtitle="Review candidates based on last customer modification and appointment history. This is advisory only; records are never automatically archived or deleted."
      >
        <RetentionForm
          key={String(policy.data?.version ?? 0)}
          tenant={tenant}
          days={policy.data?.inactive_days ?? 365}
          version={policy.data?.version ?? 0}
          canSave={w.permissions.has('customer.update')}
        />
        <p>
          <a href={'/app/' + tenant + '/customers'}>Review customer directory</a>
        </p>
      </Card>
      <div className="section-gap" />
      <Card title="Successful import history (latest 100)">
        <DataTable columns={['Batch', 'Records', 'Imported (PKT)']} rowCount={runs.data?.length ?? 0}>
          {(runs.data ?? []).map((r) => (
            <tr key={r.id}>
              <td>{r.id}</td>
              <td>{r.row_count}</td>
              <td>{new Date(r.created_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}</td>
            </tr>
          ))}
        </DataTable>
      </Card>
    </>
  );
}
