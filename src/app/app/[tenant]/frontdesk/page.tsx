import type { Metadata } from 'next';
import { BookingWorkspace } from '@/components/bookings/BookingWorkspace';
import { loadBookingData } from '@/modules/bookings/repository';
import { requireWorkspace } from '@/modules/tenancy/context';
import { NoAccess } from '@/components/catalog/NoAccess';
export const metadata: Metadata = { title: 'Front desk' };
export default async function FrontDesk({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params,
    workspace = await requireWorkspace(tenant, `/app/${tenant}/frontdesk`);
  if (!workspace.permissions.has('frontdesk.view')) return <NoAccess section="Front desk" />;
  return <BookingWorkspace tenant={tenant} data={await loadBookingData(workspace)} mode="frontdesk" />;
}
