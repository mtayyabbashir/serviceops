import { describe, expect, it } from 'vitest';
import { safeMfaReturnPath } from '@/modules/identity/mfa-return';

describe('safeMfaReturnPath', () => {
  it.each([
    ['/app/elmwood-dental/customers', '/app/elmwood-dental/customers'],
    ['/app/elmwood-dental/appointments?view=week', '/app/elmwood-dental/appointments?view=week'],
    ['/app/elmwood-dental', '/app/elmwood-dental'],
  ])('keeps permitted URLs within the current workspace (%s)', (raw, expected) => {
    expect(safeMfaReturnPath(raw, 'elmwood-dental')).toBe(expected);
  });

  it.each([
    '/app/aura-skin/customers',
    '/app/elmwood-dentalish/customers',
    '/platform',
    '/app/elmwood-dental/profile',
    '/app/elmwood-dental/../aura-skin',
    '//example.com/app/elmwood-dental',
    'https://example.com',
    '%2Fapp%2Felmwood-dental%2Fcustomers',
    '/app/elmwood-dental//customers',
    '',
    null,
    ['/app/elmwood-dental/customers'],
  ])('rejects untrusted return values (%j)', (raw) => {
    expect(safeMfaReturnPath(raw, 'elmwood-dental')).toBeNull();
  });

  it('rejects malformed tenant slugs', () => {
    expect(safeMfaReturnPath('/app/other/customers', 'other/../../platform')).toBeNull();
  });
});
