'use client';
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Field } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Badge, Button, DataTable, PageHead, Stat } from '@/components/ui/primitives';
import { resendOwnerInvitation, updateTenant } from '@/modules/platform/actions';
import type { OwnerInvitation } from '@/modules/platform/directory';
import { ALLOWED_STATUS } from '@/modules/platform/errors';
import { PLAN_LABEL, joinedLabel } from '@/modules/platform/labels';
import { OnboardWizard } from './OnboardWizard';

export interface TenantRow {
  id: string;
  name: string;
  industry: string;
  plan: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  branches: number;
  members: number;
  owners: { name: string | null; email: string }[];
  ownerInvitation: OwnerInvitation | null;
}

/** Owner invitation shown while nobody owns the business yet (FEAT-008b). */
function invitationBadge(inv: OwnerInvitation): string {
  if (inv.status === 'pending') return 'owner_invited';
  return `invitation_${inv.status}`;
}

const DELIVERY_HINT: Record<string, string> = {
  queued: 'Email queued',
  processing: 'Email sending',
  sent: 'Email sent',
  delivered: 'Email delivered',
  delayed: 'Email delayed',
  bounced: 'Email bounced',
  complained: 'Marked as spam',
  suppressed: 'Address suppressed',
  failed: 'Email failed',
};

const STATUS_LABEL: Record<string, string> = {
  trial: 'Trial',
  active: 'Active',
  suspended: 'Suspended (access paused)',
  closed: 'Closed (final)',
};

/** Prototype `tenantsPage()` + tenant edit dialog, backed by the FEAT-008 database functions. */
export function TenantDirectory({ rows }: { rows: TenantRow[] }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<TenantRow | null>(null);
  const [plan, setPlan] = useState('starter');
  const [status, setStatus] = useState('trial');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [onboarding, setOnboarding] = useState(false);
  const [resending, setResending] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((t) =>
      [
        t.name,
        t.industry,
        t.plan,
        t.status,
        ...t.owners.flatMap((o) => [o.name ?? '', o.email]),
        t.ownerInvitation?.email ?? '',
        t.ownerInvitation?.name ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [rows, query]);

  function resend(row: TenantRow) {
    if (resending) return;
    setResending(row.id);
    startTransition(async () => {
      const result = await resendOwnerInvitation({ tenantId: row.id });
      setResending(null);
      if (!result.ok) {
        toast(result.error ?? 'Couldn’t resend the invitation.', true);
        return;
      }
      toast(`Invitation sent again to ${row.ownerInvitation?.email ?? 'the owner'}`);
      router.refresh();
    });
  }

  function open(row: TenantRow) {
    setEditing(row);
    setPlan(row.plan);
    setStatus(row.status);
    setReason('');
    setError(null);
  }

  const needsReason =
    editing !== null && status !== editing.status && ['suspended', 'closed'].includes(status);
  const unchanged = editing !== null && status === editing.status && plan === editing.plan;
  const reasonMissing = needsReason && reason.trim().length < 5;

  function save() {
    if (!editing || pending || unchanged || reasonMissing) return;
    setError(null);
    startTransition(async () => {
      const result = await updateTenant({
        tenantId: editing.id,
        plan,
        status,
        reason,
        expectedUpdatedAt: editing.updatedAt,
      });
      if (!result.ok) {
        if (result.code === 'tenant_version_conflict') {
          // Someone else changed it: close, reload the directory and say so.
          setEditing(null);
          toast(result.error ?? 'This business was changed by someone else.', true);
          router.refresh();
          return;
        }
        setError(result.error ?? 'Couldn’t save the change.');
        return;
      }
      toast(`${editing.name} updated`);
      setEditing(null);
      router.refresh();
    });
  }

  return (
    <>
      <PageHead
        eyebrow="SAAS ADMIN CONSOLE"
        title="Business directory"
        subtitle="Onboard organizations and administer every customer tenant."
        actions={
          <Button icon="plus" onClick={() => setOnboarding(true)}>
            Onboard new business
          </Button>
        }
      />
      <div className="grid three">
        <Stat
          label="Total organizations"
          value={rows.length}
          icon="building"
          detail="Managed customer accounts"
        />
        <Stat
          label="Active subscriptions"
          value={rows.filter((t) => t.status === 'active').length}
          icon="check"
          detail="Subscribed businesses"
          theme="blue"
        />
        <Stat
          label="In trial"
          value={rows.filter((t) => t.status === 'trial').length}
          icon="clock"
          detail="Potential conversions"
          theme="gold"
        />
      </div>
      <div className="section-gap" />
      <div className="card">
        <div className="toolbar">
          <div className="toolbar-left">
            <input
              className="input"
              type="search"
              placeholder="Search businesses..."
              aria-label="Search businesses"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <span className="subtle small" aria-live="polite">
            {filtered.length} {filtered.length === 1 ? 'result' : 'results'}
          </span>
        </div>
        <DataTable
          caption="Business directory"
          columns={['Business', 'Owner', 'Branches', 'Team', 'Plan', 'Status', 'Joined', 'Actions']}
          rowCount={filtered.length}
          emptyTitle="No matching businesses"
        >
          {filtered.map((t) => (
            <tr key={t.id}>
              <td>
                <div className="person-cell">
                  <span className="avatar" aria-hidden="true">
                    {t.name
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((w) => w[0])
                      .join('')
                      .toUpperCase()}
                  </span>
                  <span className="primary-col">
                    {t.name}
                    <small>{t.industry}</small>
                  </span>
                </div>
              </td>
              <td>
                {t.owners.length === 0 && t.ownerInvitation ? (
                  <div>
                    {t.ownerInvitation.name ?? t.ownerInvitation.email}
                    <div className="tiny muted">{t.ownerInvitation.email}</div>
                    <div style={{ marginTop: 5 }}>
                      <Badge status={invitationBadge(t.ownerInvitation)} />{' '}
                      {t.ownerInvitation.delivery ? (
                        <span className="tiny muted">{DELIVERY_HINT[t.ownerInvitation.delivery] ?? ''}</span>
                      ) : null}
                    </div>
                  </div>
                ) : t.owners.length === 0 ? (
                  <span className="muted">No owner yet</span>
                ) : (
                  t.owners.map((o) => (
                    <div key={o.email}>
                      {o.name ?? o.email}
                      <div className="tiny muted">{o.email}</div>
                    </div>
                  ))
                )}
              </td>
              <td>{t.branches}</td>
              <td>{t.members}</td>
              <td>
                <span className="pill">{PLAN_LABEL[t.plan] ?? t.plan}</span>
              </td>
              <td>
                <Badge status={t.status} />
              </td>
              <td>{joinedLabel(t.createdAt)}</td>
              <td>
                <div className="table-actions">
                  <Button variant="" size="sm" onClick={() => open(t)} aria-label={`Manage ${t.name}`}>
                    Manage
                  </Button>
                  {t.owners.length === 0 &&
                  t.ownerInvitation &&
                  t.ownerInvitation.status !== 'accepted' &&
                  ['trial', 'active'].includes(t.status) ? (
                    <Button
                      variant="soft"
                      size="sm"
                      icon="mail"
                      onClick={() => resend(t)}
                      disabled={resending !== null}
                      aria-label={`Resend owner invitation for ${t.name}`}
                    >
                      {resending === t.id ? 'Sending…' : 'Resend invite'}
                    </Button>
                  ) : null}
                </div>
              </td>
            </tr>
          ))}
        </DataTable>
      </div>

      {onboarding ? (
        <OnboardWizard
          onClose={() => setOnboarding(false)}
          onDone={(message) => {
            setOnboarding(false);
            toast(message);
            router.refresh();
          }}
        />
      ) : null}

      {editing ? (
        <Modal
          open
          title={`Manage ${editing.name}`}
          subtitle="Platform administration · plan and account status"
          onClose={() => !pending && setEditing(null)}
          footer={
            <>
              <Button variant="" onClick={() => setEditing(null)} disabled={pending}>
                Cancel
              </Button>
              <Button
                icon="check"
                type="submit"
                form="tenant-form"
                variant={status === 'closed' && editing.status !== 'closed' ? 'danger' : 'primary'}
                disabled={pending || unchanged || reasonMissing}
              >
                {pending ? 'Saving…' : 'Save changes'}
              </Button>
            </>
          }
        >
          <form
            id="tenant-form"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            {error ? (
              <div className="warning-box" role="alert" style={{ marginBottom: 15 }}>
                {error}
              </div>
            ) : null}
            {editing.status === 'closed' ? (
              <div className="info-box" style={{ marginBottom: 15 }}>
                This business is closed. Closed businesses can’t be changed in the console.
              </div>
            ) : null}
            <div className="form-grid">
              <Field
                name="plan"
                label="Plan"
                type="select"
                options={[
                  ['starter', 'Starter'],
                  ['growth', 'Growth'],
                  ['enterprise', 'Enterprise'],
                ]}
                value={plan}
                disabled={editing.status === 'closed'}
                onChange={(e) => setPlan(e.target.value)}
              />
              <Field
                name="status"
                label="Account status"
                type="select"
                options={(ALLOWED_STATUS[editing.status] ?? [editing.status]).map(
                  (s) => [s, STATUS_LABEL[s] ?? s] as const,
                )}
                value={status}
                disabled={editing.status === 'closed'}
                onChange={(e) => {
                  setStatus(e.target.value);
                  if (!['suspended', 'closed'].includes(e.target.value)) setReason('');
                }}
              />
              {needsReason ? (
                <Field
                  className="full"
                  name="reason"
                  label="Reason (recorded in the audit log)"
                  type="textarea"
                  required
                  minLength={5}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              ) : null}
            </div>
            {status === 'suspended' && editing.status !== 'suspended' ? (
              <div className="warning-box" style={{ marginTop: 15 }}>
                Everyone in this business loses access immediately until it is reactivated.
              </div>
            ) : null}
            {status === 'closed' && editing.status !== 'closed' ? (
              <div className="warning-box" style={{ marginTop: 15 }}>
                Closing is final in the console: members lose access and the business can’t be reopened here.
              </div>
            ) : null}
          </form>
        </Modal>
      ) : null}
    </>
  );
}
