'use client';
import { Card, PageHead } from '@/components/ui/primitives';
import { CustomerPicker } from './CustomerPicker';

/**
 * Customers page for booking-only roles (customer.search_minimal without customer.view, e.g. Mobile
 * Booking Agent): the booking customer lookup on its own, with no directory, profiles or export. Until
 * bookings exist (FEAT-014) this is where such roles find or add a customer.
 */
export function CustomerLookup({ tenant, canCreate }: { tenant: string; canCreate: boolean }) {
  return (
    <>
      <PageHead title="Customer lookup" subtitle="Find a customer by phone number or name before booking." />
      <h2 className="sr-only">Customer search</h2>
      <Card title="Find a customer" subtitle="Results show the name and a masked phone number only">
        <CustomerPicker tenant={tenant} canCreate={canCreate} />
      </Card>
      <p className="quick-hint" style={{ marginTop: 14 }}>
        Booking-only access: full customer profiles, notes and exports aren’t available to your role.
      </p>
    </>
  );
}
