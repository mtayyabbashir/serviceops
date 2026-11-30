import { Badge, Card, DataTable } from '@/components/ui/primitives';
import { initials } from '@/lib/format';
import { MemberStatusControl } from './MemberStatusControl';

export interface MemberRow {
  membershipId: string;
  version: number;
  isSelf: boolean;
  name: string;
  roles: { name: string; branch: string | null; key?: string | null }[];
  status: string;
  activatedAt: string | null;
}

const DATE = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Karachi',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/**
 * Read-only member list from existing RLS (memberships, membership_roles, profiles). FEAT-005 replaces this
 * section with the full member directory (email, last sign-in, row actions) on the same page.
 */
export function MembersCard({
  rows,
  tenant,
  canManage,
  canSuspend,
}: {
  rows: MemberRow[];
  tenant: string;
  canManage: boolean;
  canSuspend: boolean;
}) {
  return (
    <Card title="Team members" subtitle="Manage access to this business">
      <DataTable
        caption="Team members"
        columns={['Member', 'Role & branch', 'Status', 'Member since', 'Actions']}
        rowCount={rows.length}
        emptyTitle="No team members to show"
      >
        {rows.map((m) => (
          <tr key={m.membershipId} data-testid="member-row">
            <td>
              <div className="person-cell">
                <span className="avatar purple">{initials(m.name)}</span>
                <span className="primary-col">{m.name}</span>
              </div>
            </td>
            <td>
              {m.roles.length ? (
                m.roles.map((r) => (
                  <div key={`${r.name}-${r.branch ?? ''}`}>
                    {r.name}
                    <span className="tiny muted"> · {r.branch ?? 'All branches'}</span>
                  </div>
                ))
              ) : (
                <span className="muted">—</span>
              )}
            </td>
            <td>
              <Badge status={m.status} />
            </td>
            <td>{m.activatedAt ? DATE.format(new Date(m.activatedAt)) : '—'}</td>
            <td>
              {!m.isSelf && !m.roles.some((r) => r.key === 'business_admin') ? (
                <MemberStatusControl
                  tenant={tenant}
                  membershipId={m.membershipId}
                  version={m.version}
                  status={m.status}
                  canManage={canManage}
                  canSuspend={canSuspend}
                />
              ) : (
                <span className="muted">Protected</span>
              )}
            </td>
          </tr>
        ))}
      </DataTable>
    </Card>
  );
}
