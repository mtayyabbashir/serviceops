import { describe, expect, it } from 'vitest';
import { portalPayload, profileSchema, passwordSchema } from '@/modules/portal/schema';
import { safeNextPath } from '@/lib/http/safe-redirect';

const id = '11111111-1111-4111-8111-111111111111';
describe('customer portal validation', () => {
  it('requires valid profile and password', () => {
    expect(profileSchema.safeParse({ name: 'Test customer', phone: '+923001234567' }).success).toBe(true);
    expect(profileSchema.safeParse({ name: 'Test customer', phone: '123' }).success).toBe(false);
    expect(passwordSchema.safeParse('short').success).toBe(false);
  });
  it('requires an offset-aware booking timestamp and versioned cancellation', () => {
    const base = { op: 'book', branchId: id, serviceId: id, staffId: id };
    expect(portalPayload.safeParse({ ...base, startsAt: '2026-12-03T10:00:00+05:00' }).success).toBe(true);
    expect(portalPayload.safeParse({ ...base, startsAt: '2026-12-03T10:00:00' }).success).toBe(false);
    expect(portalPayload.safeParse({ op: 'cancel', appointmentId: id, version: 0 }).success).toBe(false);
  });
  it('only permits safe portal redirects', () => {
    expect(safeNextPath('/portal/elmwood-dental')).toBe('/portal/elmwood-dental');
    expect(safeNextPath('/portal/../platform')).toBe('/app');
    expect(safeNextPath('//untrusted.example/portal')).toBe('/app');
  });
});
