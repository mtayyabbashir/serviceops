import { Badge, Card, DataTable } from '@/components/ui/primitives';
import { initials } from '@/lib/format';
import { MemberRolesDialog, type AssignableOption } from './MemberRolesDialog';
import { MemberStatusControl } from './MemberStatusControl';

export interface MemberRow {
  membershipId: string;
  version: number;
  isSelf: boolean;
  name: string;
  email: string | null;
  roles: {
    roleId: string;
    name: string;
    branchId: string | null;
    branch: string | null;
    key?: string | null;
  }[];
  status: string;
  activatedAt: string | null;
  lastSignInAt: string | null;
}

const DATE = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Karachi',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/**
 * FEAT-005 member directory (USER_MANAGEMENT §2): members the viewer may see, with email, roles and
 * last sign-in, and the row actions the viewer may use. Every action is re-checked in the database
 * (delegation, Business Admin authority, last-admin protection, versions).
 */
export function MembersCard({
  rows,
  tenant,
  canManage,
  canSuspend,
  roleOptions,
}: {
  rows: MemberRow[];
  tenant: string;
  canManage: boolean;
  canSuspend: boolean;
  /** Assignments the viewer may make (`assignable_roles`); empty when they hold no role.assign. */
  roleOptions: AssignableOption[];
}) {
  return (
    <Card title="Team members" subtitle="Manage access to this business">
      <DataTable
        caption="Team members"
        columns={['Member', 'Role & branch', 'Status', 'Last sign-in', 'Member since', 'Actions']}
        rowCount={rows.length}
        emptyTitle="No team members to show"
      >
        {rows.map((m) => (
          <tr key={m.membershipId} data-testid="member-row">
            <td>
              <div className="person-cell">
                <span className="avatar purple">{initials(m.name)}</span>
                <span>
                  <span className="primary-col">{m.name}</span>
                  {m.email ? <div className="tiny muted">{m.email}</div> : null}
                </span>
              </div>
            </td>
            <td>
              {m.roles.length ? (
                m.roles.map((r) => (
                  <div key={`${r.roleId}-${r.branchId ?? ''}`}>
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
            <td>{m.lastSignInAt ? DATE.format(new Date(m.lastSignInAt)) : 'Never'}</td>
            <td>{m.activatedAt ? DATE.format(new Date(m.activatedAt)) : '—'}</td>
            <td>
              {m.isSelf ? (
                <span className="muted">You</span>
              ) : (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                  {roleOptions.length ? (
                    <MemberRolesDialog
                      tenant={tenant}
                      membershipId={m.membershipId}
                      version={m.version}
                      memberName={m.name}
                      current={m.roles}
                      options={roleOptions}
                    />
                  ) : null}
                  <MemberStatusControl
                    tenant={tenant}
                    membershipId={m.membershipId}
                    version={m.version}
                    status={m.status}
                    canManage={canManage}
                    canSuspend={canSuspend}
                  />
                </div>
              )}
            </td>
          </tr>
        ))}
      </DataTable>
    </Card>
  );
}
