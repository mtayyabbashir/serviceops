'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Badge, Button, Card, DataTable } from '@/components/ui/primitives';
import { initials } from '@/lib/format';
import { resendInvitation, revokeInvitation } from '@/modules/invitations/actions';

export interface InvitationRow {
  id: string;
  email: string;
  name: string | null;
  roleName: string;
  branchName: string | null;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  expiresAt: string;
  sendCount: number;
  lastSentAt: string;
  invitedBy: string | null;
  delivery: string | null;
  canManage: boolean;
}

/** Delivery status from real outbox/webhook events only (USER_ONBOARDING §5 "never silently succeed"). */
const DELIVERY_LABEL: Record<string, string> = {
  queued: 'Queued',
  processing: 'Sending',
  sent: 'Sent',
  delivered: 'Delivered',
  delayed: 'Delayed',
  bounced: 'Bounced',
  complained: 'Marked as spam',
  failed: 'Failed',
  suppressed: 'Blocked (address bounced before)',
  // Unsent email with a link that was replaced, revoked or expired (review MN-3).
  cancelled: 'Cancelled',
};

const DATE = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Karachi',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

/** Pending and recent invitations with resend / revoke (FR-006-06..08). */
export function InvitationsCard({
  tenant,
  rows,
  validity,
}: {
  tenant: string;
  rows: InvitationRow[];
  validity: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [revoking, setRevoking] = useState<InvitationRow | null>(null);

  function resend(row: InvitationRow) {
    startTransition(async () => {
      const res = await resendInvitation({ tenant, invitationId: row.id });
      if (!res.ok) {
        toast(res.error ?? 'Couldn’t resend the invitation.', true);
        return;
      }
      toast(`Invitation sent again to ${row.email}`);
      router.refresh();
    });
  }

  function revoke(row: InvitationRow) {
    startTransition(async () => {
      const res = await revokeInvitation({ tenant, invitationId: row.id });
      setRevoking(null);
      if (!res.ok) {
        toast(res.error ?? 'Couldn’t revoke the invitation.', true);
        return;
      }
      toast(`Invitation for ${row.email} revoked`);
      router.refresh();
    });
  }

  const pendingCount = rows.filter((r) => r.status === 'pending').length;
  return (
    <Card
      title="Invitations"
      subtitle={`${pendingCount} pending · links are valid for ${validity} and can be used once`}
    >
      <DataTable
        caption="Invitations"
        columns={['Invitee', 'Role', 'Status', 'Email delivery', 'Expires', 'Invited by', 'Actions']}
        rowCount={rows.length}
        emptyTitle="No invitations yet"
      >
        {rows.map((r) => (
          <tr key={r.id} data-testid="invitation-row" data-email={r.email}>
            <td>
              <div className="person-cell">
                <span className="avatar gold">{initials(r.name || r.email)}</span>
                <span className="primary-col">
                  {r.name || r.email}
                  <small>{r.email}</small>
                </span>
              </div>
            </td>
            <td>
              {r.roleName}
              <div className="tiny muted">{r.branchName ?? 'All branches'}</div>
            </td>
            <td>
              <Badge status={r.status} />
            </td>
            <td data-testid="invitation-delivery">
              {r.delivery ? (
                <span className={r.delivery === 'bounced' || r.delivery === 'failed' ? 'badge red' : 'pill'}>
                  {DELIVERY_LABEL[r.delivery] ?? r.delivery}
                </span>
              ) : (
                <span className="muted">—</span>
              )}
              {r.sendCount > 1 ? <div className="tiny muted">Sent {r.sendCount} times</div> : null}
            </td>
            <td>{r.status === 'pending' ? DATE.format(new Date(r.expiresAt)) : '—'}</td>
            <td>{r.invitedBy ?? '—'}</td>
            <td>
              {r.status === 'pending' && r.canManage ? (
                <div className="table-actions">
                  <Button
                    variant=""
                    size="sm"
                    disabled={pending}
                    onClick={() => resend(r)}
                    aria-label={`Resend invitation to ${r.email}`}
                  >
                    Resend
                  </Button>
                  <button
                    type="button"
                    className="action-btn"
                    title="Revoke invitation"
                    aria-label={`Revoke invitation to ${r.email}`}
                    disabled={pending}
                    onClick={() => setRevoking(r)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              ) : (
                <span className="muted">—</span>
              )}
            </td>
          </tr>
        ))}
      </DataTable>
      {revoking ? (
        <Modal
          open
          size="narrow"
          title="Revoke invitation?"
          subtitle={revoking.email}
          onClose={() => !pending && setRevoking(null)}
          footer={
            <>
              <Button variant="" onClick={() => setRevoking(null)} disabled={pending}>
                Cancel
              </Button>
              <Button variant="danger" icon="trash" onClick={() => revoke(revoking)} disabled={pending}>
                {pending ? 'Revoking…' : 'Revoke invitation'}
              </Button>
            </>
          }
        >
          <p className="small">
            The link in the email stops working immediately. You can invite this person again later.
          </p>
        </Modal>
      ) : null}
    </Card>
  );
}
