import { describe, expect, it } from 'vitest';
import {
  availabilityInput,
  bookingInput,
  dayOf,
  dayParam,
  rescheduleInput,
  statusInput,
} from '@/modules/bookings/schema';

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

describe('FEAT-014 review hardening input rules', () => {
  it('refuses the online channel for staff bookings (the portal uses it)', () => {
    expect(bookingInput.safeParse({ ...good, source: 'online' }).success).toBe(false);
    expect(bookingInput.safeParse({ ...good, source: 'walk_in' }).success).toBe(true);
  });
  it('accepts undoing a check-in or restoring a no-show as a move back to confirmed', () => {
    expect(
      statusInput.safeParse({ tenant: good.tenant, id: ID, status: 'confirmed', version: 3 }).success,
    ).toBe(true);
  });
  it('validates a reschedule', () => {
    const move = { tenant: good.tenant, id: ID, version: 1, staffId: ID, startsAt: good.startsAt };
    expect(rescheduleInput.safeParse(move).success).toBe(true);
    expect(rescheduleInput.safeParse({ ...move, staffId: 'x' }).success).toBe(false);
    expect(rescheduleInput.safeParse({ ...move, startsAt: '2026-12-14 10:00' }).success).toBe(false);
    expect(rescheduleInput.safeParse({ ...move, version: 0 }).success).toBe(false);
  });
  it('reads a single ?day= value and ignores repeated ones', () => {
    expect(dayOf({ day: '2026-12-09' })).toBe('2026-12-09');
    expect(dayOf({ day: ['2026-12-09', '2026-12-10'] })).toBeUndefined();
    expect(dayOf({})).toBeUndefined();
    expect(dayParam.safeParse('2026-12-09').success).toBe(true);
    expect(dayParam.safeParse('12/09/2026').success).toBe(false);
  });
  it('validates an availability request', () => {
    const ask = { tenant: good.tenant, branchId: ID, serviceId: ID, day: '2026-12-09' };
    expect(availabilityInput.safeParse(ask).success).toBe(true);
    expect(availabilityInput.safeParse({ ...ask, staffId: ID }).success).toBe(true);
    expect(availabilityInput.safeParse({ ...ask, day: '2026-12-09T10:00' }).success).toBe(false);
    expect(availabilityInput.safeParse({ ...ask, serviceId: 'x' }).success).toBe(false);
  });
});
