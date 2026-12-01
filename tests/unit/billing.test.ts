import { describe, expect, it } from 'vitest';
import { billingInput, changeInput } from '@/modules/billing/schema';
import { safeNextPath } from '@/lib/http/safe-redirect';

const id = '11111111-1111-4111-8111-111111111111';
describe('subscription billing validation', () => {
  it('requires a positive integer price and supported entitlements', () => {
    const payload = {
      op: 'plan_save',
      code: 'starter',
      name: 'Starter',
      monthlyPaisa: 490000,
      annualPaisa: 4900000,
      branchLimit: 1,
      memberLimit: 5,
      staffLimit: 5,
      bookingLimit: 500,
      features: ['tasks'],
      active: true,
      version: 0,
    };
    expect(billingInput.safeParse({ key: id, payload }).success).toBe(true);
    expect(billingInput.safeParse({ key: id, payload: { ...payload, monthlyPaisa: 0 } }).success).toBe(false);
    expect(
      billingInput.safeParse({ key: id, payload: { ...payload, features: ['admin_override'] } }).success,
    ).toBe(false);
  });
  it('requires explicit settlement confirmation', () => {
    const payload = {
      op: 'settle',
      tenantId: id,
      version: 1,
      invoiceId: id,
      amountPaisa: 490000,
      method: 'bank_transfer',
      reference: 'verified receipt',
      confirmed: true,
    };
    expect(billingInput.safeParse({ key: id, payload }).success).toBe(true);
    expect(billingInput.safeParse({ key: id, payload: { ...payload, confirmed: false } }).success).toBe(
      false,
    );
  });
  it('validates plan changes and narrow billing redirects', () => {
    expect(
      changeInput.safeParse({ slug: 'elmwood-dental', plan: 'growth', cycle: 'annual', version: 1 }).success,
    ).toBe(true);
    expect(safeNextPath('/billing/elmwood-dental')).toBe('/billing/elmwood-dental');
    expect(safeNextPath('/billing/../platform')).toBe('/app');
  });
});
