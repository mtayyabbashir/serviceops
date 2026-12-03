import { describe, expect, it } from 'vitest';
import { industryInput, packCodes } from '@/modules/industry/schema';
const key = '11111111-1111-4111-8111-111111111111';
describe('industry extensions', () => {
  it('supports eight industry packs', () => expect(packCodes).toHaveLength(8));
  it('validates configurable booking policy', () => {
    const payload = {
      op: 'service_rule',
      serviceId: key,
      enabled: true,
      noticeMinutes: 120,
      onlineAllowed: false,
      checks: ['room_ready'],
      version: 0,
    };
    const base = { tenant: 'elmwood-dental', key, payload };
    expect(industryInput.safeParse(base).success).toBe(true);
    expect(industryInput.safeParse({ ...base, payload: { ...payload, noticeMinutes: -1 } }).success).toBe(
      false,
    );
    expect(
      industryInput.safeParse({ ...base, payload: { ...payload, checks: ['medical_history'] } }).success,
    ).toBe(false);
  });
});
