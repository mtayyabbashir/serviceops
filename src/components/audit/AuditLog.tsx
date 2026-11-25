'use client';
import { useState, useTransition } from 'react';
import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Button, DataTable, PageHead } from '@/components/ui/primitives';
import { statusClass } from '@/lib/format';
import { exportAuditCsv } from '@/modules/audit/actions';
import type { AuditEventView } from '@/modules/audit/present';
import { MAX_DATE, MIN_DATE, type AuditFilters } from '@/modules/audit/schema';

type Option = readonly [value: string, label: string];

/** Prototype badge markup with the same words as the Outcome filter (review m6). */
function OutcomeBadge({ event }: { event: Pick<AuditEventView, 'outcome' | 'outcomeLabel'> }) {
  return <span className={`badge ${statusClass(event.outcome)}`}>{event.outcomeLabel}</span>;
}

function query(filters: AuditFilters, extra: Record<string, string | number> = {}) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...filters, ...extra }))
    if (v !== undefined && v !== '') params.set(k, String(v));
  const s = params.toString();
  return s ? `?${s}` : '';
}

/** Prototype `auditPage()`: page head with export, toolbar with search, the log table; plus filters,
 * keyset paging and a detail dialog. Every value shown here was masked on the server. */
export function AuditLog({
  tenant,
  events,
  filters,
  olderCursor,
  newerCursor,
  paged,
  categories,
  actors,
}: {
  tenant: string;
  events: AuditEventView[];
  filters: AuditFilters;
  olderCursor: number | null;
  newerCursor: number | null;
  /** True when the URL carries a page cursor (so an empty page can offer a way back). */
  paged: boolean;
  categories: readonly Option[];
  actors: readonly Option[];
}) {
  const toast = useToast();
  const [viewing, setViewing] = useState<AuditEventView | null>(null);
  const [exporting, startExport] = useTransition();
  const base = `/app/${tenant}/audit`;
  const filtered = Object.values(filters).some((v) => v !== undefined);

  const onExport = () =>
    startExport(async () => {
      const res = await exportAuditCsv({
        tenant,
        filters: Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined)),
      });
      if (!res.ok || res.csv === undefined) {
        toast(res.error ?? 'The export failed. Please try again.', true);
        return;
      }
      const url = URL.createObjectURL(new Blob([res.csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename ?? 'activity-log.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(
        res.truncated
          ? `Exported the newest ${res.rows?.toLocaleString('en-PK')} events (limit reached). Narrow the filters for older events.`
          : `Exported ${res.rows?.toLocaleString('en-PK')} events`,
      );
    });

  return (
    <>
      <PageHead
        title="Activity & audit"
        subtitle="Review sign-in, security and configuration changes recorded for this business."
        actions={
          <button type="button" className="btn" onClick={onExport} disabled={exporting} aria-busy={exporting}>
            <Icon name="download" size={14} /> {exporting ? 'Exporting…' : 'Export log'}
          </button>
        }
      />
      <div className="card">
        <form className="toolbar" method="get" action={base} role="search" aria-label="Filter activity">
          <div className="toolbar-left">
            <Icon name="search" size={16} />
            <input
              className="input"
              name="q"
              type="search"
              aria-label="Search activity"
              placeholder="Search audit history..."
              defaultValue={filters.q ?? ''}
              maxLength={100}
              style={{ height: 35 }}
            />
            <select
              className="select"
              name="category"
              aria-label="Activity type"
              defaultValue={filters.category ?? ''}
            >
              <option value="">All activity</option>
              {categories.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
            <select
              className="select"
              name="outcome"
              aria-label="Outcome"
              defaultValue={filters.outcome ?? ''}
            >
              <option value="">Any outcome</option>
              <option value="success">Success</option>
              <option value="denied">Refused</option>
              <option value="failure">Failed</option>
            </select>
            <select
              className="select"
              name="actor"
              aria-label="Performed by"
              defaultValue={filters.actor ?? ''}
            >
              <option value="">Anyone</option>
              {actors.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
              <option value="system">System</option>
              <option value="platform">Platform</option>
            </select>
            <input
              className="input"
              type="date"
              name="from"
              min={MIN_DATE}
              max={MAX_DATE}
              aria-label="From date"
              defaultValue={filters.from ?? ''}
              style={{ width: 150, height: 35 }}
            />
            <input
              className="input"
              type="date"
              name="to"
              min={MIN_DATE}
              max={MAX_DATE}
              aria-label="To date"
              defaultValue={filters.to ?? ''}
              style={{ width: 150, height: 35 }}
            />
          </div>
          <div className="toolbar-right">
            {filtered ? (
              <a className="btn sm" href={base}>
                <Icon name="close" size={14} /> Clear
              </a>
            ) : null}
            <button type="submit" className="btn sm primary">
              <Icon name="filter" size={14} /> Apply filters
            </button>
          </div>
        </form>
        <DataTable
          columns={['Time', 'Performed by', 'Activity', 'Type', 'Outcome', 'Details']}
          rowCount={events.length}
          emptyTitle={filtered ? 'No activity matches these filters' : 'No logged activity'}
          caption="Activity and audit log"
        >
          {events.map((e) => (
            <tr key={e.id}>
              <td>
                <time title={e.timeFull}>{e.time}</time>
              </td>
              <td className="primary-col">{e.actor}</td>
              <td>{e.actionLabel}</td>
              <td>{e.category}</td>
              <td>
                <OutcomeBadge event={e} />
              </td>
              <td>
                <button
                  type="button"
                  className="text-link"
                  onClick={() => setViewing(e)}
                  aria-label={`View details: ${e.actionLabel}, ${e.time}`}
                >
                  Details
                </button>
              </td>
            </tr>
          ))}
        </DataTable>
        {olderCursor || newerCursor || paged ? (
          <nav className="card-foot" aria-label="Activity pages">
            {newerCursor ? (
              <a className="btn sm" href={`${base}${query(filters, { after: newerCursor })}`}>
                <Icon name="left" size={14} /> Newer
              </a>
            ) : paged && events.length === 0 ? (
              <a className="btn sm" href={`${base}${query(filters)}`}>
                <Icon name="left" size={14} /> Back to newest
              </a>
            ) : (
              <span />
            )}
            {olderCursor ? (
              <a className="btn sm" href={`${base}${query(filters, { before: olderCursor })}`}>
                Older <Icon name="chevron" size={14} />
              </a>
            ) : null}
          </nav>
        ) : null}
      </div>

      <Modal
        open={viewing !== null}
        title={viewing?.actionLabel ?? ''}
        subtitle={viewing ? viewing.timeFull : ''}
        onClose={() => setViewing(null)}
        footer={
          <Button variant="" onClick={() => setViewing(null)}>
            Close
          </Button>
        }
      >
        {viewing ? (
          // Focusable region: keyboard users can scroll long details on small screens (axe).
          <div role="region" aria-label="Event details" tabIndex={0}>
            <div className="detail-grid">
              <Detail label="Performed by" value={viewing.actor} />
              <Detail label="Outcome" value={<OutcomeBadge event={viewing} />} />
              <Detail label="Type" value={viewing.category} />
              <Detail label="Action code" value={<code>{viewing.action}</code>} />
              <Detail label="Resource" value={viewing.resource} />
              <Detail label="IP address (masked)" value={viewing.ip} />
              <Detail label="Request" value={viewing.requestId} />
              <Detail label="Event number" value={String(viewing.id)} />
            </div>
            <div className="modal-divider" />
            <h3 className="role-subheading">Details</h3>
            {viewing.details.length ? (
              <dl className="detail-grid audit-details">
                {viewing.details.map((d, i) => (
                  <div key={`${d.label}-${i}`}>
                    <dt className="detail-label">{d.label || 'Value'}</dt>
                    <dd className="detail-value">{d.value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="small muted">No additional details were recorded for this event.</p>
            )}
          </div>
        ) : null}
      </Modal>
    </>
  );
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div className="detail-label">{label}</div>
      <div className="detail-value">{value}</div>
    </div>
  );
}
