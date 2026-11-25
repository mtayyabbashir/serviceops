import { describe, expect, it } from 'vitest';
import { safeNextPath } from '@/lib/http/safe-redirect';

describe('safeNextPath (AC-003-04, threat T12)', () => {
  it.each([
    ['/app', '/app'],
    ['/app/elmwood-dental', '/app/elmwood-dental'],
    ['/app/elmwood-dental/customers?tab=vip', '/app/elmwood-dental/customers?tab=vip'],
    ['/reset-password', '/reset-password'],
  ])('allows %s', (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it.each([
    '%2Fapp%2Felmwood-dental', // double-encoded: query params arrive decoded once, so reject
    'https://evil.example/app',
    '//evil.example/app',
    '/\\evil.example',
    '\\\\evil.example',
    '%2F%2Fevil.example',
    '/%2Fevil.example',
    '%5C%5Cevil.example',
    'javascript:alert(1)',
    '/javascript:alert(1)',
    'app/elmwood',
    '/login',
    '/application',
    '/app/../login',
    '/app/%2e%2e/login',
    '/app/./x',
    '/app/%252e%252e/%252e%252e/login',
    '/app/%2e%2e/login',
    '/app//evil.example',
    '/app\u0000',
    '/app/\nSet-Cookie:x',
    '%E0%A4%A',
    '',
    'a'.repeat(600),
  ])('rejects %j', (input) => {
    expect(safeNextPath(input)).toBe('/app');
  });

  it('rejects non-strings and uses a custom fallback', () => {
    expect(safeNextPath(undefined)).toBe('/app');
    expect(safeNextPath(['/app/x'])).toBe('/app');
    expect(safeNextPath('//x', '/app/elmwood')).toBe('/app/elmwood');
  });
});
