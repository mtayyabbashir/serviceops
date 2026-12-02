import { describe, expect, it } from 'vitest';
import { newPasswordSchema, passwordProblems } from '@/modules/identity/password';
import { confirmLinkSchema, recoveryCodeSchema } from '@/modules/identity/recovery-schema';
import { RECOVERY_WINDOW_SECONDS, isRecentRecovery } from '@/modules/identity/session';

const FAKE_TOKEN_HASH = 'a1b2c3d4e5f6a7b8c9d0'; // gitleaks:allow (fake test value)

describe('password policy (BR-ID-10)', () => {
  it('accepts a long passphrase', () => {
    expect(passwordProblems('correct horse battery staple', 'a@b.test')).toEqual([]);
  });
  it('rejects short, oversized, email-equal and space-padded passwords', () => {
    expect(passwordProblems('short')).toContain('Use at least 10 characters.');
    expect(passwordProblems('é'.repeat(40))).toContain('Use at most 72 characters.'); // 80 bytes
    expect(passwordProblems('Owner@Elmwood.test', 'owner@elmwood.test')).toContain(
      'Don’t use your email address as your password.',
    );
    expect(passwordProblems(' leading space pass')).toContain('Don’t start or end with a space.');
  });
  it('requires matching confirmation', () => {
    expect(
      newPasswordSchema.safeParse({ password: 'a long password', confirm: 'a long passwordx' }).success,
    ).toBe(false);
  });
});

describe('recovery inputs', () => {
  it('accepts complete six- or eight-digit codes, including leading zeroes', () => {
    for (const code of ['123456', '012345', '12345678', '01234567'])
      expect(recoveryCodeSchema.safeParse({ email: 'a@b.test', code }).success).toBe(true);
    for (const code of ['', '12345', '1234567', '123456789', 'abcdef', '12 456'])
      expect(recoveryCodeSchema.safeParse({ email: 'a@b.test', code }).success).toBe(false);
  });
  it('accepts only recovery/email_change token-hash links with safe characters', () => {
    expect(confirmLinkSchema.safeParse({ token_hash: FAKE_TOKEN_HASH, type: 'recovery' }).success).toBe(true);
    expect(confirmLinkSchema.safeParse({ token_hash: FAKE_TOKEN_HASH, type: 'signup' }).success).toBe(false);
    expect(
      confirmLinkSchema.safeParse({ token_hash: '<script>alert(1)</script>', type: 'recovery' }).success,
    ).toBe(false);
  });
});

describe('isRecentRecovery', () => {
  const now = 1_800_000_000;
  it('is true only for a recovery/otp method inside the window', () => {
    expect(isRecentRecovery({ amr: [{ method: 'recovery', timestamp: now - 60 }] }, now)).toBe(true);
    expect(isRecentRecovery({ amr: [{ method: 'otp', timestamp: now - 60 }] }, now)).toBe(true);
    expect(isRecentRecovery({ amr: [{ method: 'password', timestamp: now - 60 }] }, now)).toBe(false);
    expect(
      isRecentRecovery({ amr: [{ method: 'recovery', timestamp: now - RECOVERY_WINDOW_SECONDS - 1 }] }, now),
    ).toBe(false);
    expect(isRecentRecovery({}, now)).toBe(false);
    expect(isRecentRecovery(null, now)).toBe(false);
  });
});
