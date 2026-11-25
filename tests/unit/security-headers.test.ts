import { afterEach, describe, expect, it, vi } from 'vitest';

async function headersFor(vercelEnv: string | undefined) {
  vi.resetModules();
  vi.stubEnv('VERCEL_ENV', vercelEnv ?? '');
  const config = (await import('../../next.config')).default;
  const rules = (await config.headers!()) ?? [];
  return Object.fromEntries(rules.flatMap((r) => r.headers).map((h) => [h.key, h.value]));
}

describe('AC-001-09 security headers (next.config.ts)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('sets the baseline headers in every environment', async () => {
    const h = await headersFor('preview');
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(h['X-Frame-Options']).toBe('DENY');
    expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(h['Cross-Origin-Opener-Policy']).toBe('same-origin');
    expect(h['Permissions-Policy']).toContain('camera=()');
  });

  it('adds HSTS only on the production deployment', async () => {
    expect((await headersFor('production'))['Strict-Transport-Security']).toBe(
      'max-age=63072000; includeSubDomains; preload',
    );
    expect((await headersFor('preview'))['Strict-Transport-Security']).toBeUndefined();
    expect((await headersFor(undefined))['Strict-Transport-Security']).toBeUndefined();
  });
});
