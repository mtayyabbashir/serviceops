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
          label...[truncated]