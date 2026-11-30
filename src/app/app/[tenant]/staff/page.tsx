import type { Metadata } from 'next';
import { InviteMemberDialog, type InvitableOption } from '@/components/team/InviteMemberDialog';
import { InvitationsCard, type InvitationRow } from '@/components/team/InvitationsCard';
import { MembersCard, type MemberRow } from '@/components/team/MembersCard';
import { Icon } from '@/components/ui/Icon';
import { Card, EmptyState, PageHead, Stat } from '@/components/ui/primitives';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { invitationTtlHours } from '@/modules/invitations/server';
import { requireWorkspace } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Team & permissions' };

/**
 * Team & users (prototype `staffPage()`, nav id `staff`). FEAT-006 delivers the invitation part: Invite
 * employee, pending invitations with resend/revoke and delivery status, and a read-only member list from
 * existing RLS. FEAT-005 adds member management in the members section of this page.
 */
export default async function TeamPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}/staff`);
  const has = (code: Parameters<typeof workspace.permissions.has>[0]) => workspace.permissions.has(code);
  const canViewUsers = has('user.view');
  const canInvite = has('user.invite');
  if (!canViewUsers && !canInvite && !has('staff.view')) {
    return (
      <>
        <PageHead title="No access" subtitle="Team & permissions" />
        <Card title="You don’t have access to this page" subtitle="Your role doesn’t include this area">
          <EmptyState
            title="Access restricted"
            description="If you need this area for your work, ask your business administrator to update your role."
          />
        </Card>
      </>
    );
  }

  const supabase = await createSupabaseServerClient();
  const tenantId = workspace.tenant.id;
  const [membersRes, invitationsRes, invitableRes] = await Promise.all([
    canViewUsers
      ? supabase
          .from('memberships')
          .select(
            'id, user_id, status, version, activated_at, membership_roles(roles(name, key), branches(name))',
          )
          .eq('tenant_id', tenantId)
      : Promise.resolve({ data: [], error: null }),
    canViewUsers || canInvite
      ? supabase.rpc('list_invitations', { p_tenant_id: tenantId })
      : Promise.resolve({ data: [], error: null }),
    canInvite
      ? supabase.rpc('invitable_roles', { p_tenant_id: tenantId })
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (membersRes.error || invitationsRes.error || invitableRes.error)
    throw new Error('Could not load the team');

  const memberships = membersRes.data ?? [];
  const profilesRes = memberships.length
    ? await supabase
        .from('profiles')
        .select('id, first_name, last_name')
        .in(
          'id',
          memberships.map((m) => m.user_id),
        )
    : { data: [], error: null };
  if (profilesRes.error) throw new Error('Could not load the team');
  const names = new Map(
    (profilesRes.data ?? []).map((p) => [p.id, [p.first_name, p.last_name].filter(Boolean).join(' ')]),
  );

  type RoleLink = { roles: { name: string; key: string | null } | null; branches: { name: string } | null };
  const members: MemberRow[] = memberships
    .map((m) => {
      const links = (m.membership_roles ?? []) as unknown as RoleLink[];
      return {
        membershipId: m.id,
        version: m.version,
        isSelf: m.user_id === workspace.user.id,
        name: names.get(m.user_id) || 'Team member',
        roles: links
          .filter((l) => l.roles)
          .map((l) => ({ name: l.roles!.name, branch: l.branches?.name ?? null, key: l.roles!.key })),
        status: m.status,
        activatedAt: m.activated_at,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const roleKeys = (m: (typeof members)[number]) => m.roles.map((r) => r.key);

  const invitations: InvitationRow[] = (invitationsRes.data ?? []).map((i) => ({
    id: i.id,
    email: i.email,
    name: [i.first_name, i.last_name].filter(Boolean).join(' ') || null,
    roleName: i.role_name,
    branchName: i.branch_name,
    status: i.status as InvitationRow['status'],
    expiresAt: i.expires_at,
    sendCount: i.send_count,
    lastSentAt: i.last_sent_at,
    invitedBy: i.invited_by_name,
    delivery: i.delivery_status,
    canManage: i.can_manage,
  }));
  const invitable: InvitableOption[] = (invitableRes.data ?? []).map((o) => ({
    roleId: o.role_id,
    roleName: o.role_name,
    scope: o.scope as InvitableOption['scope'],
    branchId: o.branch_id,
    branchName: o.branch_name,
  }));

  const active = members.filter((m) => m.status === 'active');
  const ttl = invitationTtlHours();
  const validity =
    ttl % 24 === 0 ? `${ttl / 24} ${ttl === 24 ? 'day' : 'days'}` : `${ttl} ${ttl === 1 ? 'hour' : 'hours'}`;
  return (
    <>
      <PageHead
        title="Team & permissions"
        subtitle="Invite employees, assign roles, configure skills and manage working hours."
        actions={
          <>
            {invitable.length ? (
              <InviteMemberDialog tenant={tenant} options={invitable} validity={validity} />
            ) : null}
            {has('role.view') || has('role.manage') ? (
              <a className="btn" href={`/app/${tenant}/permissions`}>
                <Icon name="shield" size={15} /> Manage roles
              </a>
            ) : null}
          </>
        }
      />
      <h2 className="sr-only">Team overview</h2>
      <div className="grid four">
        <Stat label="Team members" value={members.length} icon="users" detail="Across this organization" />
        <Stat
          label="Service providers"
          value={active.filter((m) => roleKeys(m).includes('service_provider')).length}
          icon="user"
          detail="Bookable team members"
          theme="blue"
        />
        <Stat
          label="Front-desk staff"
          value={active.filter((m) => roleKeys(m).includes('receptionist')).length}
          icon="frontdesk"
          detail="Customer support"
          theme="gold"
        />
        <Stat
          label="Pending invitations"
          value={invitations.filter((i) => i.status === 'pending').length}
          icon="userplus"
          detail="Waiting to be accepted"
          theme="purple"
        />
      </div>
      <div className="section-gap" />
      {canViewUsers || canInvite ? (
        <InvitationsCard tenant={tenant} rows={invitations} validity={validity} />
      ) : null}
      <div className="section-gap" />
      {canViewUsers ? (
        <MembersCard
          rows={members}
          tenant={tenant}
          canManage={has('user.manage')}
          canSuspend={has('user.suspend')}
        />
      ) : (
        <Card title="Team members" subtitle="Managed by your business administrator">
          <EmptyState
            title="Member list not available"
            description="Your role doesn’t include viewing team members."
          />
        </Card>
      )}
    </>
  );
}
