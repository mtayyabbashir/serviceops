import { describe, expect, it } from 'vitest';
import {
  OPTIONAL_MODULES,
  isModuleEnabled,
  isPathDisabled,
  parseEnabledModules,
  type EnabledModules,
} from '@/modules/access/modules';
import { WORKSPACE_NAVIGATION, filterNavigation } from '@/modules/access/navigation';
import { BUSINESS_ADMIN_PERMISSIONS, type PermissionCode } from '@/modules/access/permissions';

const pilot: EnabledModules = new Set();
const admin = new Set<PermissionCode>(BUSINESS_ADMIN_PERMISSIONS);

describe('parseEnabledModules', () => {
  it('defaults to every module locally and in CI, and to the pilot core on Vercel', () => {
    expect(parseEnabledModules(undefined, false)).toBe('all');
    expect(parseEnabledModules('', true)).toEqual(new Set());
  });

  it('accepts all, pilot and an explicit list of optional modules', () => {
    expect(parseEnabledModules('all', true)).toBe('all');
    expect(parseEnabledModules(' Pilot ', false)).toEqual(new Set());
    expect(parseEnabledModules('notifications, portal', true)).toEqual(new Set(['notifications', 'portal']));
  });

  it('tolerates empty entries and "pilot" inside a list', () => {
    expect(parseEnabledModules('pilot,notifications,', true)).toEqual(new Set(['notifications']));
    expect(parseEnabledModules(' , ', false)).toBe('all');
  });

  it('refuses unknown module names instead of silently enabling or disabling', () => {
    expect(() => parseEnabledModules('notifications,crmm', true)).toThrow(/unknown module\(s\) crmm/);
  });
});

describe('isPathDisabled (pilot scope)', () => {
  it.each([
    '/app/acme/leads',
    '/app/acme/campaigns',
    '/app/acme/portal/checkout',
    '/app/acme/integrations',
    '/app/acme/subscription',
    '/app/acme/notifications',
    '/app/acme/appointment-checklist',
    '/portal/acme/login',
    '/api/v1/customers',
    '/api/jobs/whatsapp',
    '/api/webhooks/whatsapp',
    '/billing/acme',
    '/helpdesk/acme',
    '/support-desk',
    '/platform/plans',
    '/platform/support',
  ])('turns off %s', (path) => {
    expect(isPathDisabled(path, pilot)).toBe(true);
  });

  it.each([
    '/app/acme',
    '/app/acme/calendar',
    '/app/acme/frontdesk',
    '/app/acme/appointments',
    '/app/acme/customers',
    '/app/acme/payments/invoice/123',
    '/app/acme/packages',
    '/app/acme/analytics',
    '/app/acme/staff',
    '/app/acme/audit',
    '/platform',
    '/platform/tenants',
    '/api/jobs/email-outbox',
    '/api/webhooks/resend',
    '/api/campaigns/unsubscribe',
    '/login',
    '/portals',
    '/billingx',
  ])('keeps %s', (path) => {
    expect(isPathDisabled(path, pilot)).toBe(false);
  });

  it('decodes the path before matching and refuses malformed encoding', () => {
    expect(isPathDisabled('/api/%761/customers', pilot)).toBe(true);
    expect(isPathDisabled('/app/acme/%6Ceads', pilot)).toBe(true);
    expect(isPathDisabled('/app/acme/%E0%A4%A', pilot)).toBe(true);
  });

  it('a module enabled on top of the pilot core is reachable again', () => {
    const withPortal: EnabledModules = new Set(['portal']);
    expect(isPathDisabled('/portal/acme/login', withPortal)).toBe(false);
    expect(isPathDisabled('/app/acme/portal', withPortal)).toBe(false);
    expect(isPathDisabled('/app/acme/leads', withPortal)).toBe(true);
  });

  it('all modules on: nothing is disabled', () => {
    for (const [, m] of Object.entries(OPTIONAL_MODULES)) {
      for (const seg of m.workspace) expect(isPathDisabled(`/app/acme/${seg}`, 'all')).toBe(false);
      for (const p of m.paths) expect(isPathDisabled(p, 'all')).toBe(false);
    }
    expect(isModuleEnabled('billing', 'all')).toBe(true);
    expect(isModuleEnabled('billing', pilot)).toBe(false);
  });
});

describe('filterNavigation with the pilot scope', () => {
  it('a Business Admin sees only pilot modules', () => {
    const ids = filterNavigation(WORKSPACE_NAVIGATION, admin, pilot).flatMap((g) => g.items.map((i) => i.id));
    for (const off of [
      'notifications',
      'leads',
      'tasks',
      'inventory',
      'campaigns',
      'portal',
      'subscription',
      'support',
    ])
      expect(ids).not.toContain(off);
    for (const on of [
      '',
      'calendar',
      'appointments',
      'frontdesk',
      'customers',
      'services',
      'staff',
      'payments',
      'audit',
    ])
      expect(ids).toContain(on);
  });

  it('every optional workspace segment exists in navigation (no stale module routes)', () => {
    const ids = new Set(WORKSPACE_NAVIGATION.flatMap((g) => g.items.map((i) => i.id)));
    for (const [, m] of Object.entries(OPTIONAL_MODULES))
      for (const seg of m.workspace) expect(ids).toContain(seg);
  });
});
