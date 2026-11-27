import { describe, it, expect } from 'vitest';
import { paymentInput, rupeesToPaisa } from '@/modules/payments/schema';
const id = '11111111-1111-4111-8111-111111111111';
const base = {
  tenant: 'elmwood-dental',
  appointmentId: id,
  amount: '500.50',
  method: 'cash',
  idempotencyKey: id,
};
describe('FEAT-016 payment input', () => {
  it('works in integer paisa', () => {
    expect(rupeesToPaisa('50')).toBe(5000);
    expect(rupeesToPaisa('50.05')).toBe(5005);
  });
  it('accepts a normal payment', () => expect(paymentInput.safeParse(base).success).toBe(true));
  it('refuses signed, negative or imprecise amounts', () => {
    for (const value of ['-1', '+1', '100.001', '0x10', '1e5', ''])
      expect(paymentInput.safeParse({ ...base, amount: value }).success).toBe(false);
  });
  it('requires a valid method and idempotency key', () => {
    expect(paymentInput.safeParse({ ...base, method: 'wire' }).success).toBe(false);
    expect(paymentInput.safeParse({ ...base, idempotencyKey: 'invalid' }).success).toBe(false);
  });
});
