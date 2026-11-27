import { describe, expect, it } from 'vitest';
import { onboardingInput } from '@/modules/platform/onboarding-schema';

const valid = {
  name: 'My Dental Clinic',
  slug: 'my-dental-clinic',
  industry: 'Dental Clinic',
  plan: 'starter',
  branchName: 'Main Branch',
  branchCity: 'Lahore',
  branchAddress: '',
  ownerEmail: 'owner@example.com',
  ownerFirst: 'Alice',
  ownerLast: 'Khan',
};
describe('FEAT-018 platform business onboarding schema', () => {
  it('accepts valid business, branch and owner', () => {
    expect(onboardingInput.safeParse(valid).success).toBe(true);
  });
  it('rejects invalid workspace names and unsupported plans', () => {
    expect(onboardingInput.safeParse({ ...valid, slug: '../admin' }).success).toBe(false);
    expect(onboardingInput.safeParse({ ...valid, slug: 'ab' }).success).toBe(false);
    expect(onboardingInput.safeParse({ ...valid, plan: 'superuser' }).success).toBe(false);
  });
  it('rejects incomplete owner and branch details', () => {
    expect(onboardingInput.safeParse({ ...valid, ownerEmail: 'invalid' }).success).toBe(false);
    expect(onboardingInput.safeParse({ ...valid, ownerFirst: '' }).success).toBe(false);
    expect(onboardingInput.safeParse({ ...valid, branchCity: '' }).success).toBe(false);
  });
  it('normalizes user-supplied names and emails', () => {
    const res = onboardingInput.parse({
      ...valid,
      name: '  My   Dental  Clinic ',
      ownerEmail: ' OWNER@EXAMPLE.COM ',
    });
    expect(res.name).toBe('My Dental Clinic');
    expect(res.ownerEmail).toBe('owner@example.com');
  });
});
