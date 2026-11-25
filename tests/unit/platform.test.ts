import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { safeNextPath } from '@/lib/http/safe-redirect';
import { ALLOWED_STATUS, platformErrorMessage } from '@/modules/platform/errors';

const migration = readFileSync('supabase/migrations/20261125174855_feat008_platform_console.sql', 'utf8');

describe('platform console (FEAT-008a)', () => {
  it('allows post-login redirects into the console, nothing that only looks like it', () => {
    expect(safeNextPath('/platform')).toBe('/platform');
    expect(safeNextPath('/platform/tenants')).toBe('/platform/tenants');
    expect(safeNextPath('/platformx')).toBe('/app');
    expect(safeNextPath('/platform/../admin')).toBe('/app');
    expect(safeNextPath('//platform')).toBe('/app');
  });

  it('has user-facing text for every error key the platform RPCs raise (except script-only ones)', () => {
    const keys = [
      ...new Set([...migration.matchAll(/raise exception '([a-z_]+)'/g)].map((m) => m[1]!)),
    ].filter((k) => !['unknown_user', 'platform_admin_exists'].includes(k));
    expect(keys.length).toBeGreaterThan(5);
    const fallback = platformErrorMessage('__unknown__');
    for (const key of keys) expect(platformErrorMessage(key), key).not.toBe(fallback);
  });

  it('offers exactly the status changes the database allows (D8-2)', () => {
    expect(ALLOWED_STATUS).toEqual({
      trial: ['trial', 'active', 'suspended', 'closed'],
      active: ['active', 'suspended', 'closed'],
      suspended: ['suspended', 'active', 'closed'],
      closed: ['closed'],
    });
    expect(migration).toContain("(v_old.status = 'trial' and p_status in ('active', 'suspended', 'closed'))");
    expect(migration).toContain("(v_old.status = 'active' and p_status in ('suspended', 'closed'))");
    expect(migration).toContain("(v_old.status = 'suspended' and p_status in ('active', 'closed'))");
  });
});
