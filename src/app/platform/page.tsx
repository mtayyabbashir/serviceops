import type { Metadata } from 'next';
import Link from 'next/link';
import { Icon } from '@/components/ui/Icon';
import { Badge, Card, DataTable, EmptyState, PageHead, Stat } from '@/components/ui/primitives';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/modules/platform/context';
import { loadDirectory } from '@/modules/platform/directory';
import { PLAN_LABEL } from '@/modules/platform/labels';

export const metadata: Metadata = { title: 'Platform overview' };

const ACTION_LABEL: Record<string, string> = {
  'platform.admin.bootstrapped': 'First platform admin created',
  'platform.tenant.updated': 'Business plan or status changed',
  'platform.tenant.provisioned': 'New business onboarded',
  'platform.owner_invitation.resent': 'Owner invitation sent again',
  'role.created': 'Custom role created',
  'role.updated': 'Custom role edited',
  'role.archived': 'Custom role archived',
  'role.restored': 'Custom role restored',
  'access.role_change.denied': 'Role change refused',
  'access.role_status.denied': 'Role archive/restore refused',
  'auth.login': 'Sign-in',
  'auth.logout': 'Sign-out',
  'auth.mfa.enroll': 'Two-step verification turned on',
  'auth.mfa.remove': 'Two-step verification removed',
  'auth.mfa.verify': 'Second sign-in step',
  'auth.password.change': 'Password changed',
  'auth.password.reset': 'Password reset',
  'auth.password.recovery_requested': 'Password reset requested',
  'auth.password.recovery_verified': 'Password reset link used',
  'auth.email.change_verified': 'Email address changed',
};

function when(iso: string) {
  return new Date(iso).toLocaleString('en-PK', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Karachi',
  });
}

/** Prototype `platformPage()` with real data (FR-008-04). */
export default async function PlatformOverviewPage() {
  await requirePlatformAdmin('/platform');
  const supabase = await createSupabaseServerClient();
  const [directory, activity] = await Promise.all([
    loadDirectory(),
    supabase
      .from('audit_events')
      .select('id, occurred_at, action, outcome, tenant_id')
      // D8-8: the console feed shows platform actions only.
      .like('action', 'platform.%')
      .order('id', { ascending: false })
      .limit(6),
  ]);
  const names = new Map(directory.map((t) => [t.id, t.name]));
  const count = (status: string) => directory.filter((t) => t.status === status).length;
  const recent = directory.slice(0, 4);
  const events = activity.data ?? [];

  return (
    <>
      <PageHead
        eyebrow="SAAS ADMIN CONSOLE"
        title="Platform overview"
        subtitle="Monitor your customer businesses, product adoption and SaaS operations."
      />
      <div className="hero">
        <div>
          <small>SAAS ADMIN CONSOLE</small>
          <h2>One workspace for every service business.</h2>
          <p>Oversee organizations, plans and account status across your multi-tenant ServiceOps platform.</p>
        </div>
        <Link href="/platform/tenants" className="hero-link">
          View all businesses <Icon name="arrow" size={15} />
        </Link>
      </div>
      <div className="grid four">
        <Stat
          label="Registered businesses"
          value={directory.length}
          icon="building"
          detail="Across all service industries"
        />
        <Stat
          label="Active subscriptions"
          value={count('active')}
          icon="check"
          detail="Paying businesses"
          theme="blue"
        />
        <Stat
          label="In trial"
          value={count('trial')}
          icon="clock"
          detail="Potential conversions"
          theme="gold"
        />
        <Stat
          label="Suspended"
          value={count('suspended')}
          icon="alert"
          detail="Access paused"
          theme="purple"
        />
      </div>
      <div className="section-gap" />
      <div className="grid main-side">
        <Card
          title="Business growth"
          subtitle="Recently onboarded businesses"
          footer={
            <Link className="btn sm" href="/platform/tenants">
              Business directory <Icon name="arrow" size={14} />
            </Link>
          }
        >
          <DataTable
            caption="Recently onboarded businesses"
            columns={['Business', 'Plan', 'Status']}
            rowCount={recent.length}
            emptyTitle="No businesses yet"
          >
            {recent.map((t) => (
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
                <td>{PLAN_LABEL[t.plan] ?? t.plan}</td>
                <td>
                  <Badge status={t.status} />
                </td>
              </tr>
            ))}
          </DataTable>
        </Card>
        <Card title="Recent platform activity" subtitle="Audit trail">
          {activity.error ? (
            <div className="warning-box" role="alert">
              Couldn’t load recent activity. Reload the page to try again.
            </div>
          ) : events.length === 0 ? (
            <EmptyState
              title="No activity yet"
              description="Audited actions across the platform appear here."
            />
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }} aria-label="Recent platform activity">
              {events.map((e) => (
                <li key={e.id} className="activity-item">
                  <span className="activity-dot" aria-hidden="true">
                    <Icon name="shield" size={14} />
                  </span>
                  <div>
                    <strong>{ACTION_LABEL[e.action] ?? e.action}</strong>
                    <p>
                      {e.tenant_id ? (names.get(e.tenant_id) ?? 'A business') : 'Platform'}
                      {e.outcome !== 'success' ? ` · ${e.outcome}` : ''}
                    </p>
                  </div>
                  <time dateTime={e.occurred_at}>{when(e.occurred_at)}</time>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <div className="section-gap" />
      <div className="grid three">
        {(
          [
            [
              'building',
              'Oversee every business',
              'See each organization, its owners, branches, team size, plan and status.',
            ],
            [
              'shield',
              'Enforce tenant scope',
              'Platform access needs two-step verification and never opens business records.',
            ],
            [
              'chart',
              'Accountable changes',
              'Plan and status changes require a reason and are recorded in the audit log.',
            ],
          ] as const
        ).map(([icon, title, text]) => (
          <div key={title} className="flow-card">
            <Icon name={icon} size={20} />
            <b>{title}</b>
            <p>{text}</p>
          </div>
        ))}
      </div>
    </>
  );
}
