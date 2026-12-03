import { Badge, Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { IndustryForm, PackFields } from '@/components/industry/IndustryForm';
import { checkLabel } from '@/modules/industry/schema';
import { requireWorkspace } from '@/modules/tenancy/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export default async function VerticalPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { tenant } = await params;
  const w = await requireWorkspace(tenant, '/app/' + tenant + '/verticals');
  if (!w.permissions.has('settings.manage')) return <PageHead title="Access denied" />;
  const db = await createSupabaseServerClient();
  const q = await searchParams;
  const page = /^\d{1,5}$/.test(q.page ?? '') ? Math.max(1, Number(q.page)) : 1;
  const [packs, cfg, services] = await Promise.all([
    db.from('industry_packs').select('*').order('name'),
    db.from('industry_settings').select('*').eq('tenant_id', w.tenant.id).maybeSingle(),
    db
      .from('services')
      .select('id,name', { count: 'exact' })
      .eq('tenant_id', w.tenant.id)
      .eq('status', 'active')
      .order('name')
      .order('id')
      .range((page - 1) * 30, page * 30 - 1),
  ]);
  if (packs.error || cfg.error || services.error) throw new Error('Unable to load industry settings');
  const list = packs.data ?? [];
  const settings = cfg.data;
  const pack = list.find((p) => p.code === settings?.pack_code);
  const ids = (services.data ?? []).map((s) => s.id);
  const rules = ids.length
    ? await db.from('industry_service_rules').select('*').eq('tenant_id', w.tenant.id).in('service_id', ids)
    : null;
  if (rules?.error) throw new Error('Unable to load industry service rules');
  return (
    <>
      <PageHead
        title="Industry extensions"
        subtitle="Configure your operational terminology, preparation checklists and booking policies."
        actions={
          <a className="btn" href={'/app/' + tenant + '/appointment-checklist'}>
            Appointment checklists
          </a>
        }
      />
      <div className="grid four">
        <Stat label="Available packs" value={list.length} />
        <Stat label="Selected industry" value={pack?.name ?? 'Not selected'} />
        <Stat label="Industry rules" value={settings?.enabled ? 'Enabled' : 'Disabled'} />
        <Stat label="Active services" value={services.count ?? 0} />
      </div>
      <div className="section-gap" />
      <Card
        title="Industry configuration"
        subtitle="Switching packs disables old service rules. Existing appointment checklists are retained; no services or resources are created automatically."
      >
        <IndustryForm
          key={String(settings?.version ?? 0)}
          tenant={tenant}
          op="configure"
          label="Save industry configuration"
          fixed={{ version: settings?.version ?? 0 }}
        >
          <PackFields packs={list} initial={settings ?? undefined} />
        </IndustryForm>
      </Card>
      <div className="section-gap" />
      <Card
        title="Industry pack library"
        subtitle="Suggested services and resources are setup guidance, not preconfigured clinical workflows."
      >
        <div className="grid two">
          {list.map((p) => (
            <details key={p.code}>
              <summary>
                <strong>{p.name}</strong> {p.code === pack?.code ? <Badge status="selected" /> : null}
              </summary>
              <p>
                {p.customer_label} · {p.provider_label} · {p.visit_label}
              </p>
              <p>
                <strong>Suggested services:</strong> {p.suggested_services.join(', ')}
              </p>
              <p>
                <strong>Suggested resources:</strong> {p.suggested_resources.join(', ')}
              </p>
              <p>
                <strong>Available checks:</strong> {p.checklist_codes.map(checkLabel).join(', ')}
              </p>
            </details>
          ))}
        </div>
      </Card>
      <div className="section-gap" />
      <Card
        title="Service-specific rules"
        subtitle="Rules apply to new bookings. A disabled online rule does not prevent staff booking. Required checks must be completed before starting the appointment."
      >
        {!pack ? (
          <p>Select and save an industry pack first.</p>
        ) : !w.permissions.has('service.manage') ? (
          <p>Service management permission is also required.</p>
        ) : (
          <>
            <DataTable
              columns={['Service', 'Rule status', 'Notice / online', 'Configure']}
              rowCount={ids.length}
            >
              {(services.data ?? []).map((s) => {
                const r = rules?.data?.find((x) => x.service_id === s.id);
                return (
                  <tr key={s.id}>
                    <td>{s.name}</td>
                    <td>
                      <Badge status={settings?.enabled && r?.enabled ? 'enabled' : 'disabled'} />
                    </td>
                    <td>
                      {r?.minimum_notice_minutes ?? 0} min ·{' '}
                      {r?.online_allowed === false ? 'Staff only' : 'Online allowed'}
                    </td>
                    <td>
                      <details>
                        <summary>Edit rules</summary>
                        <IndustryForm
                          key={s.id + ':' + (r?.version ?? 0) + ':' + settings?.version}
                          tenant={tenant}
                          op="service_rule"
                          label="Save service rule"
                          fixed={{ serviceId: s.id, version: r?.version ?? 0 }}
                        >
                          <label>
                            <input type="checkbox" name="enabled" defaultChecked={r?.enabled ?? false} />{' '}
                            Enable service rule
                          </label>
                          <label>
                            Minimum booking notice (minutes)
                            <input
                              name="noticeMinutes"
                              type="number"
                              className="input"
                              min={0}
                              max={10080}
                              required
                              defaultValue={r?.minimum_notice_minutes ?? 0}
                            />
                          </label>
                          <label>
                            <input
                              type="checkbox"
                              name="onlineAllowed"
                              defaultChecked={r?.online_allowed ?? true}
                            />{' '}
                            Permit online bookings
                          </label>
                          {pack.checklist_codes.map((c) => (
                            <label key={c}>
                              <input
                                name="checks"
                                type="checkbox"
                                value={c}
                                defaultChecked={r?.checklist_codes.includes(c) ?? false}
                              />
                              {checkLabel(c)}
                            </label>
                          ))}
                        </IndustryForm>
                      </details>
                    </td>
                  </tr>
                );
              })}
            </DataTable>
            <p>
              Page {page} · {services.count ?? 0} services
            </p>
            {page > 1 ? (
              <a className="btn" href={'?page=' + (page - 1)}>
                Previous
              </a>
            ) : null}
            {page * 30 < (services.count ?? 0) ? (
              <a className="btn" href={'?page=' + (page + 1)}>
                Next
              </a>
            ) : null}
          </>
        )}
      </Card>
      <p>
        Do not use these operational checks to record diagnosis, medical history, examination findings or
        consent documents. Confirmation of an administrative step does not establish clinical consent.
      </p>
    </>
  );
}
