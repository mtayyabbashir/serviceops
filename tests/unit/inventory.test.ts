import { describe, expect, it } from 'vitest';
import { inventoryPayload } from '@/modules/inventory/schema';

const id = '11111111-1111-4111-8111-111111111111';

describe('inventory input', () => {
  it('rejects zero, fractional and negative receipts', () => {
    for (const qty of [0, -1, 1.5]) {
      expect(inventoryPayload.safeParse({ op: 'receive', orderId: id, qty }).success).toBe(false);
    }
  });
  it('rejects positive consumption and unexplained adjustments', () => {
    expect(
      inventoryPayload.safeParse({
        op: 'adjust',
        itemId: id,
        delta: 5,
        kind: 'consumption',
        reason: 'Used stock',
      }).success,
    ).toBe(false);
    expect(
      inventoryPayload.safeParse({ op: 'adjust', itemId: id, delta: -5, kind: 'adjustment', reason: '' })
        .success,
    ).toBe(false);
  });
  it('accepts a valid partial receipt', () => {
    expect(inventoryPayload.safeParse({ op: 'receive', orderId: id, qty: 5 }).success).toBe(true);
  });
});
