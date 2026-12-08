import type { Metadata } from 'next';
import { BookingWorkspace } from '@/components/bookings/BookingWorkspace';
import { loadBookingData } from '@/modules/bookings/repository';
import { requireWorkspace } from '@/modules/tenancy/context';
import { dayOf } from '@/modules/bookings/schema';
import { NoAccess } from '@/components/catalog/NoAccess';
export const metadata: Metadata = { title: 'Front desk' };
export default async function FrontDesk({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ day?: string | string[] }>;
}) {
  const { tenant } = await params,
    workspace = await requireWorkspace(tenant, `/app/${tenant}/frontdesk`);
  if (!workspace.permissions.has('frontdesk.view')) return <NoAccess section="Front desk" />;
  return (
    <BookingWorkspace
      tenant={tenant}
      data={await loadBookingData(workspace, { day: dayOf(await searchParams), days: 1 })}
      mode="frontdesk"
    />
  );
}
