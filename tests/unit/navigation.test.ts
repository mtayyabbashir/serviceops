import { describe, expect, it } from 'vitest';
import { WORKSPACE_NAVIGATION, filterNavigation, findNavItem } from '@/modules/access/navigation';
import { BUSINESS_ADMIN_PERMISSIONS, type PermissionCode } from '@/modules/access/permissions';
import { readPrototypeConstant } from './prototype-source';

const labels = (groups: ReturnType<typeof filterNavigation>) =>
  groups.map((g) => [g.label, g.items.map((i) => i.label)]);

describe('filterNavigation', () => {
  it('AC-001-02: Business Admin menu equals the prototype NAV.business_admin (read from source), except the documented blueprint deviation and enterprise extensions', () => {
    type ProtoNav = Record<string, [string, [string, string, string][]][]>;
    const proto = readPrototypeConstant<ProtoNav>('NAV').business_admin!;
    // Documented deviation (FSD AC-001-02): "Product blueprint" is the prototype's internal requirements
    // explorer (FEATURE_INVENTORY SCR-30), not a product screen, so it is not part of the application.
    const extensions: Record<string, { after: string; label: string; icon: string }> = {
      notifications: { after: 'Overview', label: 'Notification Centre', icon: 'bell' },
      'appointment-checklist': { after: 'Appointments', label: 'Appointment checklists', icon: 'clipboard' },
      campaigns: { after: 'Messaging & campaigns', label: 'Email campaigns', icon: 'message' },
      portal: { after: 'Email campaigns', label: 'Customer portal', icon: 'users' },
      'data-management': { after: 'Business settings', label: 'Data management', icon: 'layers' },
      support: { after: 'Your subscription', label: 'Help & support', icon: 'help' },
    };
    const expected = proto
      .map(([group, items]): [string, string[]] => [
        group,
        items.filter(([id]) => id !== 'blueprint').map(([, label]) => label),
      ])
      .filter(([, items]) => items.length > 0);
    for (const extension of Object.values(extensions)) {
      const group = expected.find(([, items]) => items.includes(extension.after));
      if (!group) throw new Error(`Missing navigation anchor: ${extension.after}`);
      group[1].splice(group[1].indexOf(extension.after) + 1, 0, extension.label);
    }
    expect(labels(filterNavigation(WORKSPACE_NAVIGATION, BUSINESS_ADMIN_PERMISSIONS))).toEqual(expected);
    const protoIcons = Object.fromEntries(
      proto.flatMap(([, items]) => items.map(([id, , icon]) => [id, icon])),
    );
    for (const item of WORKSPACE_NAVIGATION.flatMap((g) => g.items)) {
      const protoIcon = extensions[item.id]?.icon ?? protoIcons[item.id || 'overview'];
      // 'credit' does not exist in the prototype icon set and rendered the grid fallback.
      expect(item.icon).toBe(protoIcon === 'credit' ? 'grid' : protoIcon);
    }
  });

  it('AC-001-03: hides Payments without payment.record or finance.view', () => {
    const perms = new Set<PermissionCode>(
      [...BUSINESS_ADMIN_PERMISSIONS].filter((p) => p !== 'payment.record' && p !== 'finance.view'),
    );
    const items = filterNavigation(WORKSPACE_NAVIGATION, perms).flatMap((g) => g.items.map((i) => i.id));
    expect(items).not.toContain('payments');
    expect(items).toContain('customers');
  });

  it('shows Payments with either permission alone (anyOf semantics)', () => {
    for (const p of ['payment.record', 'finance.view'] as const) {
      const ids = filterNavigation(WORKSPACE_NAVIGATION, new Set([p])).flatMap((g) =>
        g.items.map((i) => i.id),
      );
      expect(ids).toContain('payments');
    }
  });

  it('shows only member-wide routes without management permissions', () => {
    const groups = filterNavigation(WORKSPACE_NAVIGATION, new Set());
    expect(labels(groups)).toEqual([
      ['WORKSPACE', ['Overview', 'Notification Centre']],
      ['SETUP & PLATFORM', ['Help & support']],
    ]);
  });

  it('a Mobile Booking Agent-like set (appointment.create only) cannot see management areas', () => {
    const ids = filterNavigation(
      WORKSPACE_NAVIGATION,
      new Set<PermissionCode>(['appointment.create', 'customer.search_minimal']),
    ).flatMap((g) => g.items.map((i) => i.id));
    expect(ids).toEqual(['', 'notifications', 'support']);
  });

  it('does not mutate the source navigation', () => {
    const before = JSON.stringify(WORKSPACE_NAVIGATION);
    filterNavigation(WORKSPACE_NAVIGATION, new Set());
    expect(JSON.stringify(WORKSPACE_NAVIGATION)).toBe(before);
  });

  it('every item id is unique', () => {
    const ids = WORKSPACE_NAVIGATION.flatMap((g) => g.items.map((i) => i.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('findNavItem finds by id and returns undefined for unknown ids', () => {
    expect(findNavItem(WORKSPACE_NAVIGATION, 'customers')?.title).toBe('Customers');
    expect(findNavItem(WORKSPACE_NAVIGATION, 'nope')).toBeUndefined();
  });
});
