import type { Metadata } from 'next';
import { BookingWorkspace } from '@/components/bookings/BookingWorkspace';
import { loadBookingData } from '@/modules/bookings/repository';
import { requireWorkspace } from '@/modules/tenancy/context';
import { dayOf } from '@/modules/bookings/schema';
import { NoAccess } from '@/components/catalog/NoAccess';
export const metadata: Metadata = { title: 'Appointments' };
export default async function AppointmentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ day?: string | string[] }>;
}) {
  const { tenant } = await params,
    workspace = await requireWorkspace(tenant, `/app/${tenant}/appointments`);
  if (
    !workspace.permissions.has('appointment.create') &&
    !workspace.permissions.has('appointment.view') &&
    !workspace.permissions.has('appointment.view_own')
  )
    return <NoAccess section="Appointments" />;
  return (
    <BookingWorkspace
      tenant={tenant}
      data={await loadBookingData(workspace, { day: dayOf(await searchParams), days: 7 })}
      mode="appointments"
    />
  );
}
