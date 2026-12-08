import { Card, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { requirePlatformAdmin } from '@/modules/platform/context';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { metricsSchema } from '@/modules/data-management/schema';
import { csvLine } from '@/modules/customers/csv';

export default async function PlatformAnalytics({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  await requirePlatformAdmin('/platform/platform_analytics');
  const q = await searchParams;
  const days = [7, 30, 90].includes(Number(q.days)) ? Number(q.days) : 30;
  const db = await createSupabaseServerClient();
  const r = await db.rpc('data_platform_metrics', { p_days: days });
  if (r.error) throw new Error('Unable to load platform metrics');
  const d = metricsSchema.parse(r.data);
  const max = Math.max(1, ...d.daily.map((x) => x.bookings));
  const retention = d.prior_booking_active_businesses
    ? Math.round((100 * d.repeat_booking_businesses) / d.prior_booking_active_businesses) + '%'
    : '—';
  const csv = [
    csvLine(['Business', 'Status', 'Branches', 'Members', 'Bookings in selected period']),
    ...d.usage.map((x) => csvLine([x.name, x.status, x.branches, x.members, x.bookings])),
  ].join('\r\n');
  return (
    <>
      <PageHead
        eyebrow="SAAS ADMIN CONSOLE"
        title="Platform analytics"
        subtitle="Aggregate business adoption and operational indicators; no customer identities."
      />
      <form method="get">
        <label>
          Period
          <select className="input" name="days" defaultValue={days}>
            {[7, 30, 90].map((n) => (
              <option key={n} value={n}>
                {n} days
              </option>
            ))}
          </select>
        </label>
        <button className="btn" type="submit">
          Apply
        </button>
      </form>
      <div className="grid four">
        <Stat label="Businesses" value={d.businesses} />
        <Stat label="Active businesses" value={d.active_businesses} />
        <Stat label="Trials" value={d.trial_businesses} />
        <Stat label="New businesses" value={d.new_businesses} />
        <Stat label="Active branches" value={d.active_branches} />
        <Stat label="Active memberships" value={d.active_members} />
        <Stat label="Bookings created" value={d.bookings} />
        <Stat label="Booking-active businesses" value={d.booking_active_businesses} />
        <Stat
          label="Repeat booking activity"
          value={retention}
          detail="Prior-period booking-active businesses also active this period; not subscription retention"
        />
      </div>
      <div className="section-gap" />
      <Card
        title="Bookings created by day (PKT)"
        subtitle="Only dates with bookings are displayed. Rolling period starts at current time minus selected days."
      >
        {d.daily.length ? (
          d.daily.map((x) => (
            <div key={x.day}>
              <span>
                {x.day} · {x.bookings}
              </span>
              <div
                aria-hidden="true"
                style={{
                  background: 'currentColor',
                  height: 8,
                  width: (100 * x.bookings) / max + '%',
                  opacity: 0.5,
                  marginBottom: 8,
                }}
              />
            </div>
          ))
        ) : (
          <p>No bookings in period.</p>
        )}
      </Card>
      <div className="section-gap" />
      <Card title="Industry distribution">
        <DataTable columns={['Industry', 'Businesses']} rowCount={d.industries.length}>
          {d.industries.map((x) => (
            <tr key={x.industry}>
              <td>{x.industry}</td>
              <td>{x.businesses}</td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card
        title="Business usage (top 100 by bookings)"
        extra={
          <a
            className="btn"
            download={'business-usage-' + days + '-days.csv'}
            href={'data:text/csv;charset=utf-8,' + encodeURIComponent('\uFEFF' + csv)}
          >
            Export aggregate CSV
          </a>
        }
      >
        <DataTable
          columns={['Business', 'Status', 'Branches', 'Members', 'Bookings']}
          rowCount={d.usage.length}
        >
          {d.usage.map((x) => (
            <tr key={x.id}>
              <td>{x.name}</td>
              <td>{x.status}</td>
              <td>{x.branches}</td>
              <td>{x.members}</td>
              <td>{x.bookings}</td>
            </tr>
          ))}
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card
        title="Operational queue indicators"
        subtitle="Database queue counts, not external uptime or delivery guarantees."
      >
        <div className="grid four">
          <Stat label="Email queue" value={d.email_queue} />
          <Stat label="Failed email records in period" value={d.email_failed} />
          <Stat label="Queued workflows" value={d.workflow_queued ?? 'Unavailable'} />
          <Stat label="Failed workflows" value={d.workflow_failed ?? 'Unavailable'} />
        </div>
      </Card>
    </>
  );
}
