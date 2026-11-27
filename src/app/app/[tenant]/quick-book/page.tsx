import type { Metadata } from 'next';
import { BookingWorkspace } from '@/components/bookings/BookingWorkspace';
import { loadBookingData } from '@/modules/bookings/repository';
import { requireWorkspace } from '@/modules/tenancy/context';
import { NoAccess } from '@/components/catalog/NoAccess';
export const metadata: Metadata = { title: 'Quick booking' };
export default async function QuickBooking({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params,
    workspace = await requireWorkspace(tenant, `/app/${tenant}/quick-book`);
  if (!workspace.permissions.has('appointment.create')) return <NoAccess section="Quick booking" />;
  return <BookingWorkspace tenant={tenant} data={await loadBookingData(workspace)} mode="quick" />;
}
