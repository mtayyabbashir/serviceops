import { describe, expect, it } from 'vitest';
import { businessDay, cashVariance, dayBounds, validDay } from '@/modules/payments/finance';

describe('finance calculations', () => {
  it('uses Karachi calendar days', () => {
    expect(businessDay(new Date('2026-11-30T20:00:00Z'))).toBe('2026-12-01');
    expect(dayBounds('2026-12-01')).toEqual(['2026-11-30T19:00:00.000Z', '2026-12-01T19:00:00.000Z']);
  });
  it('rejects impossible dates', () => {
    expect(validDay('2026-02-30')).toBe(false);
    expect(validDay('2026-02-28')).toBe(true);
  });
  it('subtracts refunds and reports signed variance', () => {
    expect(cashVariance(10000, 50000, 10000, 49000)).toBe(-1000);
    expect(cashVariance(10000, 50000, 10000, 50000)).toBe(0);
  });
});
