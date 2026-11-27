import type { Metadata } from 'next';
import Link from 'next/link';
import type { IconName } from '@/components/ui/icon-paths';
import { Card, EmptyState, PageHead, Stat } from '@/components/ui/primitives';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requireWorkspace } from '@/modules/tenancy/context';

export const metadata: Metadata = { title: 'Business overview' };

type OverviewMetric = {
  label: string;
  value: number;
  icon: IconName;
  detail: string;
  theme?: string;
};

const UPCOMING_STATUSES = ['confirmed', 'checked_in', 'in_service'];

/**
 * The overview intentionally requests only data the current user has permission to view.
 * Every query also runs as the user and is restricted by tenant ID and database RLS.
 * Booking-only agents do not get aggregate customer or appointment information.
 */
export default async function OverviewPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  const workspace = await requireWorkspace(tenant, `/app/${tenant}`);
  const can = (permission: Parameters<typeof workspace.permissions.has>[0]) =>
    workspace.permissions.has(permission);
  const tenantId = workspace.tenant.id;
  const supabase = await createSupabaseServerClient();
  const counts: Promise<OverviewMetric>[] = [];
  const canViewAppointments = can('appointment.view') || can('appointment.view_own');

  if (canViewAppointments) {
    counts.push(
      (async () => {
        const now = new Date();
        const end = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
        const { count, error } = await supabase
          .from('appointments')
          .select('id', { count: 'exact', head: true })
          .eq('tenant_id', tenantId)
          .in('status', UPCOMING_STATUSES)
          .gte('starts_at', now.toISOString())
          .lt('starts_at', end.toISOString());
        if (error) throw new Error('Could not load appointment statistics');
        return {
          label: can('appointment.view') ? 'Upcoming appointments' : 'My upcoming appointments',
          value: count ?? 0,
          icon: 'calendar',
          detail: 'Next 7 days · active bookings',
          theme: 'blue',
        };
      })(),
    );
  }

  if (can('customer.view')) {
    counts.push(
      (async () => {
        const { count, error } = await supabase
          .from('customers')
          .select('id', { count: 'exact', head: true })
          .eq('tenant_id', tenantId)
          .eq('status', 'active');
        if (error) throw new Error('Could not load customer statistics');
        return { label: 'Active customers', value: count ?? 0, icon: 'users', detail: 'Customer directory' };
      })(),
    );
  }

  if (can('service.manage') || can('appointment.view')) {
    counts.push(
      (async () => {
        const { count, error } = await supabase
          .from('services')
          .select('id', { count: 'exact', head: true })
          .eq('tenant_id', tenantId)
          .eq('status', 'active');
        if (error) throw new Error('Could not load service statistics');
        return {
          label: 'Active services',
          value: count ?? 0,
          icon: 'layers',
          detail: 'Available in the service catalog',
          theme: 'gold',
        };
      })(),
    );
  }

  if (can('staff.view')) {
    counts.push(
      (async () => {
        const { count, error } = await supabase
          .from('staff_profiles')
          .select('id', { count: 'exact', head: true })
          .eq('tenant_id', tenantId)
          .eq('status', 'active');
        if (error) throw new Error('Could not load team statistics');
        return {
          label: 'Active staff',
          value: count ?? 0,
          icon: 'user',
          detail: 'Employees and service providers',
          theme: 'purple',
        };
      })(),
    );
  }

  const metrics = await Promise.all(counts);
  const base = `/app/${tenant}`;
  const actions: { label: string; href: string }[] = [];

  if (can('appointment.create')) actions.push({ label: 'Create booking', href: `${base}/quick-book` });
  if (canViewAppointments) actions.push({ label: 'View appointments', href: `${base}/appointments` });
  if (can('frontdesk.view')) actions.push({ label: 'Open front desk', href: `${base}/frontdesk` });
  if (can('customer.view')) actions.push({ label: 'Manage customers', href: `${base}/customers` });
  if (can('roster.manage') || can('leave.request') || can('staff.view'))
    actions.push({ label: 'Rosters & leave', href: `${base}/roster` });
  if (can('service.manage')) actions.push({ label: 'Manage services', href: `${base}/services` });
  if (can('user.view') || can('user.invite'))
    actions.push({ label: 'Team & permissions', href: `${base}/staff` });
  if (can('settings.manage'))
    actions.push({ label: 'Business settings', href: `${base}/settings` });

  return (
    <>
      <PageHead
        title="Business overview"
        subtitle={`${workspace.tenant.name} · ${workspace.user.roleLabel} · Live business data`}
      />
      {metrics.length ? (
        <div className="grid four" aria-label="Business statistics">
          {metrics.map((metric) => (
            <Stat
              key={metric.label}
              label={metric.label}
              value={metric.value}
              icon={metric.icon}
              detail={metric.detail}
              theme={metric.theme}
            />
          ))}
        </div>
      ) : (
        <Card title="Your workspace" subtitle="Your access is limited to your assigned tasks">
          <EmptyState
            title="Ready to get started"
            description="Use the actions below to open the tools available for your role."
          />
        </Card>
      )}
      <div className="section-gap" />
      <Card
        title="Quick actions"
        subtitle="Only tools available to your assigned role are shown here"
      >
        <div className="grid three">
          {actions.map((action) => (
            <Link key={action.href} className="btn" href={action.href}>
              {action.label}
            </Link>
          ))}
          <Link className="btn" href={`${base}/profile`}>
            My profile &amp; security
          </Link>
        </div>
      </Card>
    </>
  );
}
