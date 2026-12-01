import { describe, expect, it } from 'vitest';
import { packagePayload } from '@/modules/packages/schema';

const id = '11111111-1111-4111-8111-111111111111';

describe('package input', () => {
  it('rejects empty service bundles and fractional sessions', () => {
    const base = {
      op: 'create',
      name: 'Test',
      kind: 'package',
      serviceIds: [id],
      sessions: 10,
      days: 30,
      pricePaisa: 10000,
    };
    expect(packagePayload.safeParse(base).success).toBe(true);
    expect(packagePayload.safeParse({ ...base, serviceIds: [] }).success).toBe(false);
    expect(packagePayload.safeParse({ ...base, sessions: 1.5 }).success).toBe(false);
  });
  it('requires confirmation for manual refunds', () => {
    expect(
      packagePayload.safeParse({ op: 'refund', purchaseId: id, reason: 'Unused', confirmed: false }).success,
    ).toBe(false);
    expect(
      packagePayload.safeParse({ op: 'refund', purchaseId: id, reason: 'Unused', confirmed: true }).success,
    ).toBe(true);
  });
});
