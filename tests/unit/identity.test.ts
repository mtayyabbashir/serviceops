import { describe, expect, it } from 'vitest';
import { emailFingerprint } from '@/modules/identity/hash';
import { LOGIN_MESSAGES, loginSchema } from '@/modules/identity/schema';

describe('login input (FR-003-02/03)', () => {
  it('normalises the email and accepts a password', () => {
    const r = loginSchema.parse({ email: '  Owner@Elmwood.TEST ', password: 'x' });
    expect(r.email).toBe('owner@elmwood.test');
  });
  it.each([
    [{ email: 'not-an-email', password: 'x' }],
    [{ email: 'a@b.test', password: '' }],
    [{ email: 'a@b.test', password: 'x'.repeat(201) }],
    [{ email: `${'a'.repeat(250)}@b.test`, password: 'x' }],
    [{ email: 'a@b.test\r\nBcc: x@y.test', password: 'x' }],
  ])('rejects %j', (input) => {
    expect(loginSchema.safeParse(input).success).toBe(false);
  });
  it('uses one message for unknown email and wrong password (BR-ID-09)', () => {
    expect(LOGIN_MESSAGES.invalidCredentials).toBe('Email or password is incorrect.');
  });
});

describe('emailFingerprint', () => {
  it('is a stable SHA-256 of the normalised email and never contains the address', () => {
    const a = emailFingerprint('Owner@Elmwood.test ');
    expect(a).toBe(emailFingerprint('owner@elmwood.test'));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toContain('elmwood');
  });
});
