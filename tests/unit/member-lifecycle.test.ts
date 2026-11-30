import { describe, expect, it } from 'vitest';
import { allowedMembershipTransitions, membershipLifecycleSchema } from '@/modules/team/lifecycle-schema';

describe('member lifecycle', () => {
  const valid = {
    tenant: 'elmwood-dental',
    membershipId: '550e8400-e29b-41d4-a716-446655440000',
    expectedVersion: 1,
    status: 'suspended',
    reason: 'Temporary absence',
  };

  it('accepts a versioned and reasoned change', () => {
    expect(membershipLifecycleSchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    { tenant: '../platform' },
    { membershipId: 'invalid' },
    { expectedVersion: -1 },
    { status: 'deleted' },
    { reason: ' ' },
  ])('rejects invalid input %j', (patch) => {
    expect(membershipLifecycleSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
  });

  it('exposes only valid status transitions', () => {
    expect(allowedMembershipTransitions('active')).toEqual(['suspended', 'deactivated']);
    expect(allowedMembershipTransitions('suspended')).toEqual(['active', 'deactivated']);
    expect(allowedMembershipTransitions('deactivated')).toEqual(['active']);
    expect(allowedMembershipTransitions('unknown')).toEqual([]);
  });
});
