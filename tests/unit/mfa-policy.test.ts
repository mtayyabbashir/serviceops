import { describe, expect, it } from 'vitest';
import { holdsHighPrivilege, mfaGate } from '@/modules/identity/mfa-policy';

const base = { aal: 'aal1', hasVerifiedFactor: false, setupRequired: false, onSecurityPage: false };

describe('mfaGate (AUTHENTICATION.md §6, D-07; inputs from the database)', () => {
  it('challenges anyone with a verified authenticator whose session is not aal2, on every page', () => {
    expect(mfaGate({ ...base, hasVerifiedFactor: true })).toBe('challenge');
    expect(mfaGate({ ...base, hasVerifiedFactor: true, onSecurityPage: true })).toBe('challenge');
    expect(mfaGate({ ...base, hasVerifiedFactor: true, aal: null })).toBe('challenge');
  });
  it('lets verified sessions through', () => {
    expect(mfaGate({ ...base, aal: 'aal2', hasVerifiedFactor: true })).toBe('ok');
  });
  it('requires set-up where the database says so, except on the security page', () => {
    expect(mfaGate({ ...base, setupRequired: true })).toBe('setup');
    expect(mfaGate({ ...base, setupRequired: true, onSecurityPage: true })).toBe('ok');
  });
  it('lets ordinary sessions through', () => {
    expect(mfaGate(base)).toBe('ok');
  });
  it('detects high-privilege permission sets', () => {
    expect(holdsHighPrivilege(['appointment.create', 'customer.view'])).toBe(false);
    expect(holdsHighPrivilege(['appointment.create', 'user.invite'])).toBe(true);
  });
});
