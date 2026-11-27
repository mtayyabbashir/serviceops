'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Field } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Badge, Button, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { initials } from '@/lib/format';
import {
  anonymiseCustomerAction,
  createCustomerAction,
  loadCustomerNotes,
  exportCustomersCsv,
  setCustomerStatusAction,
  updateCustomerAction,
} from '@/modules/customers/actions';
import { formatPkPhone } from '@/modules/customers/phone';
import {
  customerRef,
  CUSTOMER_SEGMENTS,
  SEGMENT_LABEL,
  type CustomerListItem,
  type CustomerMatch,
  type CustomerSegment,
  type CustomerStatus,
} from '@/modules/customers/types';

interface Filters {
  q: string;
  segment: CustomerSegment | 'all';
  status: CustomerStatus | 'all';
  page: number;
}

interface Branch {
  id: string;
  name: string;
  active: boolean;
}

interface Draft {
  id: string | null;
  version: number | null;
  name: string;
  phone: string;
  email: string;
  segment: CustomerSegment;
  tags: string;
  notes: string;
  marketingOptIn: boolean;
  preferredBranchId: string;
}

const STATUS_FILTERS: readonly [string, string][] = [
  ['active', 'Active customers'],
  ['archived', 'Archived'],
  ['anonymised', 'Anonymised'],
  ['all', 'All statuses'],
];

const dateFmt = new Intl.DateTimeFormat('en-PK', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Karachi',
});
const fmtDate = (iso: string | null) => (iso ? dateFmt.format(new Date(iso)) : '—');

function emptyDraft(): Draft {
  return {
    id: null,
    version: null,
    name: '',
    phone: '',
    email: '',
    segment: 'standard',
    tags: '',
    notes: '',
    marketingOptIn: false,
    preferredBranchId: '',
  };
}

function draftFrom(c: CustomerListItem): Draft {
  return {
    id: c.id,
    version: c.version,
    name: c.name,
    phone: formatPkPhone(c.phone),
    email: c.email ?? '',
    segment: c.segment,
    tags: c.tags.join(', '),
    notes: c.notes ?? '',
    marketingOptIn: c.marketingOptIn,
    preferredBranchId: c.preferredBranchId ?? '',
  };
}

/** Prototype `customersPage()`, `customerDetail()` and the customer editor, backed by FEAT-013. */
export function CustomersManager({
  tenant,
  rows,
  total,
  pageSize,
  filters,
  stats,
  branches,
  focused,
  perms,
  sessionVerified,
}: {
  tenant: string;
  rows: CustomerListItem[];
  total: number;
  pageSize: number;
  filters: Filters;
  stats: { records: number; vip: number; returning: number; optIns: number };
  branches: Branch[];
  focused: CustomerListItem | null;
  perms: { create: boolean; update: boolean; export: boolean; erase: boolean };
  sessionVerified: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState(filters.q);
  const [viewingId, setViewingId] = useState<string | null>(focused?.id ?? null);
  const focusedNotesLoaded = useRef(false);
  // Internal notes are not sent with the list; they are loaded when a profile or editor opens.
  const [notes, setNotes] = useState<Record<string, string | null>>({});
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<{
    kind: 'duplicate' | 'phone_in_use';
    matches: CustomerMatch[];
  } | null>(null);
  const [archiving, setArchiving] = useState<CustomerListItem | null>(null);
  const [erasing, setErasing] = useState<CustomerListItem | null>(null);
  const [eraseText, setEraseText] = useState('');
  const [exporting, setExporting] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);

  // The record shown in the profile: from this page, or the one the URL points at (?customer=).
  const known = new Map(rows.map((r) => [r.id, r]));
  if (focused) known.set(focused.id, focused);
  const viewing = viewingId ? (known.get(viewingId) ?? null) : null;
  const branchName = (id: string | null) => branches.find((b) => b.id === id)?.name ?? null;

  function navigate(next: Partial<Filters>, extra: Record<string, string> = {}) {
    const merged = { ...filters, page: 1, ...next };
    const params = new URLSearchParams();
    if (merged.q) params.set('q', merged.q);
    if (merged.segment !== 'all') params.set('segment', merged.segment);
    if (merged.status !== 'active') params.set('status', merged.status);
    if (merged.page > 1) params.set('page', String(merged.page));
    for (const [k, v] of Object.entries(extra)) params.set(k, v);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  useEffect(() => {
    if (!focused || focusedNotesLoaded.current) return;
    focusedNotesLoaded.current = true;
    void loadCustomerNotes({ tenant, customerId: focused.id }).then(
      (res) => res.ok && setNotes((n) => ({ ...n, [focused.id]: res.data })),
    );
  }, [focused, tenant]);

  // Debounced search (prototype filtered on every keystroke; this asks the server).
  const navigateRef = useRef(navigate);
  useEffect(() => {
    navigateRef.current = navigate;
  });
  useEffect(() => {
    if (search === filters.q) return;
    const t = setTimeout(() => navigateRef.current({ q: search.trim().slice(0, 60) }), 350);
    return () => clearTimeout(t);
  }, [search, filters.q]);

  async function fetchNotes(id: string): Promise<string | null | undefined> {
    if (id in notes) return notes[id];
    const res = await loadCustomerNotes({ tenant, customerId: id });
    if (!res.ok) {
      toast(res.error, true);
      return undefined;
    }
    setNotes((n) => ({ ...n, [id]: res.data }));
    return res.data;
  }

  async function openEditor(c?: CustomerListItem) {
    setError(null);
    setPrompt(null);
    setViewingId(null);
    if (!c) {
      setDraft(emptyDraft());
      return;
    }
    const n = await fetchNotes(c.id);
    if (n === undefined) return;
    setDraft({ ...draftFrom(c), notes: n ?? '' });
  }

  function openProfile(id: string) {
    setDraft(null);
    setViewingId(id);
    void fetchNotes(id);
  }

  function submit(confirmSharedPhone = false) {
    if (!draft || pending) return;
    setError(null);
    startTransition(async () => {
      const payload = {
        tenant,
        name: draft.name,
        phone: draft.phone,
        email: draft.email,
        segment: draft.segment,
        tags: draft.tags,
        notes: draft.notes,
        marketingOptIn: draft.marketingOptIn,
        preferredBranchId: draft.preferredBranchId || null,
        confirmSharedPhone,
      };
      const res = draft.id
        ? await updateCustomerAction({ ...payload, customerId: draft.id, version: draft.version })
        : await createCustomerAction(payload);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const out = res.data;
      if (out.status === 'duplicate' || out.status === 'phone_in_use') {
        setPrompt({ kind: out.status, matches: out.matches });
        return;
      }
      toast(
        out.status === 'created'
          ? `${out.customer.name} added`
          : out.status === 'updated'
            ? 'Customer updated'
            : 'No changes to save',
      );
      setDraft(null);
      setPrompt(null);
      router.refresh();
    });
  }

  function changeStatus(c: CustomerListItem, status: 'active' | 'archived') {
    startTransition(async () => {
      const res = await setCustomerStatusAction({ tenant, customerId: c.id, version: c.version, status });
      setArchiving(null);
      if (!res.ok) {
        toast(res.error, true);
        return;
      }
      setViewingId(null);
      toast(status === 'archived' ? `${c.name} archived` : `${c.name} restored`);
      router.refresh();
    });
  }

  function erase(c: CustomerListItem) {
    startTransition(async () => {
      const res = await anonymiseCustomerAction({
        tenant,
        customerId: c.id,
        version: c.version,
        confirmation: eraseText.trim(),
      });
      if (!res.ok) {
        toast(res.error, true);
        return;
      }
      setErasing(null);
      setEraseText('');
      setViewingId(null);
      toast('Customer data erased');
      router.refresh();
    });
  }

  function runExport() {
    startTransition(async () => {
      const res = await exportCustomersCsv({ tenant, includeArchived });
      if (!res.ok) {
        toast(res.error, true);
        return;
      }
      const blob = new Blob([res.data.csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.data.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExporting(false);
      toast(
        res.data.truncated
          ? `Exported the first ${res.data.rows.toLocaleString('en-PK')} customers`
          : `Exported ${res.data.rows.toLocaleString('en-PK')} customers`,
      );
    });
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const firstRow = total === 0 ? 0 : (filters.page - 1) * pageSize + 1;
  const lastRow = Math.min(total, filters.page * pageSize);

  return (
    <>
      <PageHead
        title="Customers"
        subtitle="Manage contact records, preferences, visits and customer relationships."
        actions={
          perms.create ? (
            <Button icon="plus" onClick={() => openEditor()}>
              Add customer
            </Button>
          ) : null
        }
      />
      <h2 className="sr-only">Customer overview</h2>
      <div className="grid four">
        <Stat label="Customer records" value={stats.records} icon="users" detail="Total profiles" />
        <Stat label="VIP customers" value={stats.vip} icon="star" detail="Tagged customers" theme="gold" />
        <Stat
          label="Returning customers"
          value={stats.returning}
          icon="refresh"
          detail="Repeat visitors"
          theme="blue"
        />
        <Stat
          label="Customer opt-ins"
          value={stats.optIns}
          icon="message"
          detail="Messaging permission"
          theme="purple"
        />
      </div>
      <div className="section-gap" />
      <div className="card">
        <div className="toolbar">
          <div className="toolbar-left">
            <Icon name="search" size={16} />
            <input
              className="input"
              type="search"
              aria-label="Search name, number or email"
              placeholder="Search name, number or email"
              maxLength={60}
              value={search}
              style={{ height: 35 }}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              className="select"
              aria-label="Segment"
              value={filters.segment}
              onChange={(e) => navigate({ segment: e.target.value as Filters['segment'] })}
            >
              <option value="all">All segments</option>
              {CUSTOMER_SEGMENTS.map((s) => (
                <option key={s} value={s}>
                  {SEGMENT_LABEL[s]}
                </option>
              ))}
            </select>
            <select
              className="select"
              aria-label="Status"
              value={filters.status}
              onChange={(e) => navigate({ status: e.target.value as Filters['status'] })}
            >
              {STATUS_FILTERS.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="toolbar-right">
            {perms.export ? (
              <Button variant="" size="sm" icon="download" onClick={() => setExporting(true)}>
                Export CSV
              </Button>
            ) : null}
          </div>
        </div>
        <DataTable
          caption="Customer directory"
          columns={['Customer', 'Contact', 'Segment', 'Total bookings', 'Joined', 'Status', 'Actions']}
          rowCount={rows.length}
          emptyTitle="No customers match your search"
        >
          {rows.map((c) => (
            <tr key={c.id}>
              <td>
                <div className="person-cell">
                  <span className="avatar">{initials(c.name)}</span>
                  <span className="primary-col">
                    {c.name}
                    <small>{customerRef(c.id)}</small>
                  </span>
                </div>
              </td>
              <td>
                {formatPkPhone(c.phone)}
                <div className="tiny muted">{c.email ?? ''}</div>
              </td>
              <td>
                <span className="pill">{SEGMENT_LABEL[c.segment]}</span>
              </td>
              <td title="Booking history arrives with appointments (FEAT-014)">—</td>
              <td>{fmtDate(c.createdAt)}</td>
              <td>
                <Badge status={c.status} />
              </td>
              <td>
                <div className="table-actions">
                  <button
                    type="button"
                    className="action-btn"
                    aria-label={`View ${c.name}`}
                    title="View profile"
                    onClick={() => openProfile(c.id)}
                  >
                    <Icon name="eye" size={15} />
                  </button>
                  {perms.update && c.status === 'active' ? (
                    <button
                      type="button"
                      className="action-btn"
                      aria-label={`Edit ${c.name}`}
                      title="Edit customer"
                      onClick={() => openEditor(c)}
                    >
                      <Icon name="edit" size={15} />
                    </button>
                  ) : null}
                </div>
              </td>
            </tr>
          ))}
        </DataTable>
        {total > 0 ? (
          <div className="card-foot">
            <span className="small muted">
              Showing {firstRow}–{lastRow} of {total}
            </span>
            {pages > 1 ? (
              <div className="table-actions">
                <Button
                  variant=""
                  size="sm"
                  disabled={filters.page <= 1}
                  onClick={() => navigate({ page: filters.page - 1 })}
                >
                  Previous
                </Button>
                <span className="small muted">
                  Page {filters.page} of {pages}
                </span>
                <Button
                  variant=""
                  size="sm"
                  disabled={filters.page >= pages}
                  onClick={() => navigate({ page: filters.page + 1 })}
                >
                  Next
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {viewing ? (
        <Modal
          open
          size="wide"
          title="Customer profile"
          subtitle="Customer timeline and account overview"
          onClose={() => setViewingId(null)}
          footer={
            <>
              <Button variant="" onClick={() => setViewingId(null)}>
                Close
              </Button>
              {perms.erase && viewing.status !== 'anonymised' ? (
                <Button variant="danger" icon="trash" onClick={() => setErasing(viewing)} disabled={pending}>
                  Erase personal data
                </Button>
              ) : null}
              {perms.update && viewing.status === 'active' ? (
                <Button variant="" onClick={() => setArchiving(viewing)} disabled={pending}>
                  Archive
                </Button>
              ) : null}
              {perms.update && viewing.status === 'archived' ? (
                <Button variant="soft" onClick={() => changeStatus(viewing, 'active')} disabled={pending}>
                  Restore customer
                </Button>
              ) : null}
              {perms.update && viewing.status === 'active' ? (
                <Button icon="edit" onClick={() => openEditor(viewing)}>
                  Edit customer
                </Button>
              ) : null}
            </>
          }
        >
          <div className="details-banner">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div className="avatar" style={{ width: 50, height: 50, fontSize: 16 }}>
                {initials(viewing.name)}
              </div>
              <div>
                <h3>{viewing.name}</h3>
                <p>
                  {formatPkPhone(viewing.phone)} · {viewing.email || 'No email'}
                </p>
              </div>
            </div>
            <Badge status={viewing.status} />
          </div>
          <div className="overview-mosaic">
            <div>
              <strong>—</strong>
              <span>Appointments</span>
            </div>
            <div>
              <strong>—</strong>
              <span>Completed visits</span>
            </div>
            <div>
              <strong>—</strong>
              <span>Recorded spend</span>
            </div>
          </div>
          <div className="modal-divider" />
          <div className="detail-grid">
            <div>
              <div className="detail-label">Segment and messaging consent</div>
              <p className="small">
                {SEGMENT_LABEL[viewing.segment]} ·{' '}
                {viewing.marketingOptIn
                  ? `Opted in${viewing.marketingOptInAt ? ` on ${fmtDate(viewing.marketingOptInAt)}` : ''}`
                  : 'Not opted in'}
              </p>
            </div>
            <div>
              <div className="detail-label">Customer reference · joined</div>
              <p className="small">
                {customerRef(viewing.id)} · {fmtDate(viewing.createdAt)}
              </p>
            </div>
            <div>
              <div className="detail-label">Preferred branch</div>
              <p className="small">{branchName(viewing.preferredBranchId) ?? 'No preference'}</p>
            </div>
            <div>
              <div className="detail-label">Tags</div>
              <p className="small">
                {viewing.tags.length
                  ? viewing.tags.map((t) => (
                      <span key={t} className="pill" style={{ marginRight: 5 }}>
                        {t}
                      </span>
                    ))
                  : 'No tags'}
              </p>
            </div>
          </div>
          <div className="detail-label">Internal notes</div>
          <p className="small" style={{ whiteSpace: 'pre-wrap' }}>
            {viewing.id in notes ? notes[viewing.id] || 'No notes recorded' : 'Loading…'}
          </p>
          <div className="modal-divider" />
          <h3 style={{ fontSize: 13 }}>Recent visit history</h3>
          <p className="small muted">
            Visit history and spend appear here once appointments and payments are connected.
          </p>
        </Modal>
      ) : null}

      {draft ? (
        <Modal
          open
          title={draft.id ? 'Edit Customer' : 'Add Customer'}
          subtitle="Customer profile and communication permissions"
          onClose={() => !pending && setDraft(null)}
          footer={
            <>
              <Button variant="" onClick={() => setDraft(null)} disabled={pending}>
                Cancel
              </Button>
              <Button icon="check" type="submit" form="customer-editor-form" disabled={pending}>
                {pending ? 'Saving…' : draft.id ? 'Save changes' : 'Create record'}
              </Button>
            </>
          }
        >
          <form
            id="customer-editor-form"
            onSubmit={(e) => {
              e.preventDefault();
              submit(false);
            }}
          >
            {error ? (
              <div className="warning-box" role="alert" style={{ marginBottom: 15 }}>
                {error}
              </div>
            ) : null}
            {prompt ? (
              <div className="warning-box" role="alert" style={{ marginBottom: 15 }}>
                <strong>
                  {prompt.kind === 'duplicate'
                    ? 'This customer already exists.'
                    : 'This phone number already belongs to another customer.'}
                </strong>{' '}
                {prompt.kind === 'duplicate'
                  ? 'A customer with this name and phone number is already on record.'
                  : 'Families can share one number. Open the existing record, or save a separate customer.'}
                <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                  {prompt.matches.map((m) => (
                    <li key={m.id}>
                      <button
                        type="button"
                        className="text-link"
                        onClick={() => {
                          setDraft(null);
                          setPrompt(null);
                          if (known.has(m.id)) setViewingId(m.id);
                          else navigate({}, { customer: m.id, status: 'all' });
                        }}
                      >
                        Open {m.name}
                      </button>{' '}
                      · {m.phoneMasked}
                      {m.status && m.status !== 'active' ? ` · ${m.status}` : ''}
                    </li>
                  ))}
                </ul>
                {prompt.kind === 'phone_in_use' ? (
                  <div style={{ marginTop: 10 }}>
                    <Button size="sm" onClick={() => submit(true)} disabled={pending}>
                      Save as a separate customer
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="form-grid">
              <Field
                name="name"
                label="Full name"
                required
                maxLength={120}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
              <Field
                name="phone"
                label="Mobile number"
                type="tel"
                required
                maxLength={30}
                hint="Pakistani number, e.g. 0300 1234567"
                value={draft.phone}
                onChange={(e) => {
                  setPrompt(null);
                  setDraft({ ...draft, phone: e.target.value });
                }}
              />
              <Field
                name="email"
                label="Email"
                type="email"
                maxLength={254}
                value={draft.email}
                onChange={(e) => setDraft({ ...draft, email: e.target.value })}
              />
              <Field
                name="segment"
                label="Customer segment"
                type="select"
                required
                options={CUSTOMER_SEGMENTS.map((s) => [s, SEGMENT_LABEL[s]] as const)}
                value={draft.segment}
                onChange={(e) => setDraft({ ...draft, segment: e.target.value as CustomerSegment })}
              />
              <Field
                name="preferredBranchId"
                label="Preferred branch"
                type="select"
                options={[
                  ['', 'No preference'],
                  ...branches
                    .filter((b) => b.active || b.id === draft.preferredBranchId)
                    .map((b) => [b.id, b.name] as const),
                ]}
                value={draft.preferredBranchId}
                onChange={(e) => setDraft({ ...draft, preferredBranchId: e.target.value })}
              />
              <Field
                name="tags"
                label="Tags"
                maxLength={400}
                hint="Separate tags with commas"
                value={draft.tags}
                onChange={(e) => setDraft({ ...draft, tags: e.target.value })}
              />
              <div className="field">
                <label>
                  <input
                    type="checkbox"
                    name="marketingOptIn"
                    checked={draft.marketingOptIn}
                    onChange={(e) => setDraft({ ...draft, marketingOptIn: e.target.checked })}
                    style={{
                      width: 18,
                      height: 18,
                      accentColor: '#087f78',
                      marginRight: 8,
                      verticalAlign: 'middle',
                    }}
                  />
                  Messaging opted in (explicit consent)
                </label>
              </div>
              <Field
                name="notes"
                label="Internal notes"
                type="textarea"
                className="full"
                maxLength={2000}
                hint="Preferences only. Don’t record medical or clinical details here."
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              />
            </div>
          </form>
        </Modal>
      ) : null}

      {archiving ? (
        <Modal
          open
          size="narrow"
          title="Archive customer?"
          subtitle={archiving.name}
          onClose={() => !pending && setArchiving(null)}
          footer={
            <>
              <Button variant="" onClick={() => setArchiving(null)} disabled={pending}>
                Cancel
              </Button>
              <Button variant="danger" onClick={() => changeStatus(archiving, 'archived')} disabled={pending}>
                Archive customer
              </Button>
            </>
          }
        >
          <p className="small">
            Archived customers disappear from booking search and the active list. Their history is kept and
            you can restore them at any time.
          </p>
        </Modal>
      ) : null}

      {erasing ? (
        <Modal
          open
          size="narrow"
          title="Erase personal data?"
          subtitle={erasing.name}
          onClose={() => !pending && setErasing(null)}
          footer={
            <>
              <Button variant="" onClick={() => setErasing(null)} disabled={pending}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => erase(erasing)}
                disabled={pending || !sessionVerified || eraseText.trim() !== 'ANONYMISE'}
              >
                Erase permanently
              </Button>
            </>
          }
        >
          <div className="warning-box" style={{ marginBottom: 14 }}>
            This permanently removes the name, phone, email, notes, tags and consent from this record. Visit
            and payment history stay, but no longer identify the person. This can’t be undone.
          </div>
          {sessionVerified ? (
            <Field
              name="confirmation"
              label="Type ANONYMISE to confirm"
              autoComplete="off"
              value={eraseText}
              onChange={(e) => setEraseText(e.target.value)}
            />
          ) : (
            <p className="small" role="note">
              Erasing customer data needs two-step verification. Set up an authenticator in your profile, then
              sign in again with it.
            </p>
          )}
        </Modal>
      ) : null}

      {exporting ? (
        <Modal
          open
          size="narrow"
          title="Export customers"
          subtitle="CSV file for spreadsheets"
          onClose={() => !pending && setExporting(false)}
          footer={
            <>
              <Button variant="" onClick={() => setExporting(false)} disabled={pending}>
                Cancel
              </Button>
              <Button icon="download" onClick={runExport} disabled={pending}>
                {pending ? 'Preparing…' : 'Download CSV'}
              </Button>
            </>
          }
        >
          <div className="field">
            <label>
              <input
                type="checkbox"
                name="includeArchived"
                checked={includeArchived}
                onChange={(e) => setIncludeArchived(e.target.checked)}
                style={{
                  width: 18,
                  height: 18,
                  accentColor: '#087f78',
                  marginRight: 8,
                  verticalAlign: 'middle',
                }}
              />
              Include archived customers
            </label>
          </div>
          <div className="info-box">
            Exports contain personal data. They are recorded in the activity log, limited to 5 per hour and
            exclude internal notes and erased records.
          </div>
        </Modal>
      ) : null}
    </>
  );
}
