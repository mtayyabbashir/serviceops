import type { Metadata } from 'next';
import { BookingWorkspace } from '@/components/bookings/BookingWorkspace';
import { loadBookingData } from '@/modules/bookings/repository';
import { requireWorkspace } from '@/modules/tenancy/context';
import { NoAccess } from '@/components/catalog/NoAccess';
export const metadata: Metadata = { title: 'Scheduling calendar' };
export default async function Calendar({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params,
    workspace = await requireWorkspace(tenant, `/app/${tenant}/calendar`);
  if (!workspace.permissions.has('calendar.view') && !workspace.permissions.has('appointment.view'))
    return <NoAccess section="Calendar" />;
  return <BookingWorkspace tenant={tenant} data={await loadBookingData(workspace)} mode="calendar" />;
}
