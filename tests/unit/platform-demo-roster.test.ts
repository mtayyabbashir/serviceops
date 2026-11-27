import { describe, expect, it } from 'vitest';
import { DEMO_ROSTER } from '@/modules/platform/demo-roster';

describe('FEAT-018 staging demo roster', () => {
  it('provides one test account for each of six business roles', () => {
    const roles = new Set<string>(DEMO_ROSTER.map((row) => row.role));
    for (const key of [
      'business_admin',
      'branch_manager',
      'receptionist',
      'cashier',
      'service_provider',
      'mobile_booking_agent',
    ]) {
      expect(roles.has(key)).toBe(true);
    }
  });
  it('uses unique synthetic email addresses', () => {
    expect(new Set(DEMO_ROSTER.map((row) => row.email)).size).toBe(DEMO_ROSTER.length);
    expect(DEMO_ROSTER.every((row) => row.email.endsWith('.test'))).toBe(true);
  });
  it('requires a specific branch for branch-scoped roles', () => {
    for (const row of DEMO_ROSTER) {
      if (row.role === 'business_admin') expect(row.branch).toBeNull();
      else expect(row.branch).toBeTruthy();
    }
  });
});
