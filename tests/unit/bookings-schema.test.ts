import { describe, expect, it } from 'vitest';
import { bookingInput, statusInput } from '@/modules/bookings/schema';

const ID = '11111111-1111-4111-8111-111111111111';
const good = {
  tenant: 'elmwood-dental',
  branchId: ID,
  customerId: ID,
  serviceId: ID,
  staffId: ID,
  startsAt: '2026-12-14T05:00:00.000Z',
  source: 'reception' as const,
  notes: '',
};
describe('FEAT-014 booking input validation', () => {
  it('accepts a properly specified appointment', () =>
    expect(bookingInput.safeParse(good).success).toBe(true));
  it('rejects missing/invalid references', () => {
    expect(bookingInput.safeParse({ ...good, customerId: '' }).success).toBe(false);
    expect(bookingInput.safeParse({ ...good, staffId: 'not-a-uuid' }).success).toBe(false);
  });
  it('refuses arbitrary channels, notes and dates', () => {
    expect(bookingInput.safeParse({ ...good, source: 'unknown' }).success).toBe(false);
    expect(bookingInput.safeParse({ ...good, notes: 'x'.repeat(501) }).success).toBe(false);
    expect(bookingInput.safeParse({ ...good, startsAt: 'tomorrow' }).success).toBe(false);
  });
  it('refuses status privilege escalation and invalid versions', () => {
    expect(
      statusInput.safeParse({ tenant: good.tenant, id: ID, status: 'deleted', version: 1 }).success,
    ).toBe(false);
    expect(
      statusInput.safeParse({ tenant: good.tenant, id: ID, status: 'completed', version: 0 }).success,
    ).toBe(false);
    expect(
      statusInput.safeParse({ tenant: good.tenant, id: ID, status: 'checked_in', version: 2 }).success,
    ).toBe(true);
  });
});
