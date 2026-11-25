import { describe, expect, it } from 'vitest';
import { adminMfaEnforced, holdsHighPrivilege, mfaGate } from '@/modules/identity/mfa-policy';

const base = {
  currentLevel: 'aal1',
  nextLevel: 'aal1',
  highPrivilege: false,
  enforced: true,
  onSecurityPage: false,
};

describe('mfaGate (AUTHENTICATION.md §6, D-07)', () => {
  it('challenges anyone with an authenticator whose session is still aal1', () => {
    expect(mfaGate({ ...base, nextLevel: 'aal2' })).toBe('challenge');
    expect(mfaGate({ ...base, nextLevel: 'aal2', onSecurityPage: true })).toBe('challenge');
  });
  it('lets verified sessions through', () => {
    expect(mfaGate({ ...base, currentLevel: 'aal2', nextLevel: 'aal2', highPrivilege: true })).toBe('ok');
  });
  it('requires setup for high-privilege people without an authenticator, except on the security page', () => {
    expect(mfaGate({ ...base, highPrivilege: true })).toBe('setup');
    expect(mfaGate({ ...base, highPrivilege: true, onSecurityPage: true })).toBe('ok');
  });
  it('does not require setup for ordinary roles, or when enforcement is off (local/test only)', () => {
    expect(mfaGate(base)).toBe('ok');
    expect(mfaGate({ ...base, highPrivilege: true, enforced: false })).toBe('ok');
  });
  it('enforcement is on unless explicitly "off"', () => {
    expect(adminMfaEnforced(undefined)).toBe(true);
    expect(adminMfaEnforced('on')).toBe(true);
    expect(adminMfaEnforced('false')).toBe(true);
    expect(adminMfaEnforced('off')).toBe(false);
  });
  it('detects high-privilege permission sets', () => {
    expect(holdsHighPrivilege(['appointment.create', 'customer.view'])).toBe(false);
    expect(holdsHighPrivilege(['appointment.create', 'user.invite'])).toBe(true);
  });
});
