import type { IconName } from '@/components/ui/icon-paths';
import type { PermissionCode } from './permissions';
import { enabledModules, isModuleEnabled, moduleForWorkspaceSegment, type EnabledModules } from './modules';

export interface NavItem {
  /** Route segment under /app/[tenant]. Empty string = overview. */
  id: string;
  label: string;
  /** Page title shown in the breadcrumb and page head (prototype PAGES map). */
  title: string;
  icon: IconName;
  /** Visible when the viewer holds at least one of these permissions. Empty = any active member. */
  anyOf: readonly PermissionCode[];
  /** Delivery wave (ROADMAP.md), shown on placeholder pages until the module is built. */
  wave: number;
}

export interface NavGroup {
  label: string;
  items: readonly NavItem[];
}

/**
 * Workspace navigation, ported from the prototype's Business Admin menu (NAV.business_admin) with the
 * same groups, order, labels and icons, plus documented enterprise modules. Visibility is derived
 * from permissions, not role names.
 */
export const WORKSPACE_NAVIGATION: readonly NavGroup[] = [
  {
    label: 'WORKSPACE',
    items: [
      { id: '', label: 'Overview', title: 'Overview', icon: 'dashboard', anyOf: [], wave: 2 },
      {
        id: 'notifications',
        label: 'Notification Centre',
        title: 'Notification Centre',
        icon: 'bell',
        anyOf: [],
        wave: 3,
      },
      {
        id: 'calendar',
        label: 'Calendar',
        title: 'Scheduling calendar',
        icon: 'calendar',
        anyOf: ['calendar.view', 'appointment.view', 'appointment.view_own'],
        wave: 2,
      },
      {
        id: 'appointments',
        label: 'Appointments',
        title: 'Appointments',
        icon: 'clipboard',
        anyOf: ['appointment.view', 'appointment.view_own'],
        wave: 2,
      },
      {
        id: 'appointment-checklist',
        label: 'Appointment checklists',
        title: 'Appointment checklists',
        icon: 'clipboard',
        anyOf: ['appointment.status.update', 'appointment.view'],
        wave: 4,
      },
      {
        id: 'frontdesk',
        label: 'Front desk',
        title: 'Front desk',
        icon: 'frontdesk',
        anyOf: ['frontdesk.view'],
        wave: 2,
      },
    ],
  },
  {
    label: 'CUSTOMERS',
    items: [
      {
        id: 'customers',
        label: 'Customers',
        title: 'Customers',
        icon: 'users',
        anyOf: ['customer.view'],
        wave: 2,
      },
      {
        id: 'leads',
        label: 'Sales pipeline',
        title: 'Sales pipeline',
        icon: 'target',
        anyOf: ['lead.manage'],
        wave: 3,
      },
    ],
  },
  {
    label: 'OPERATIONS',
    items: [
      {
        id: 'services',
        label: 'Services & pricing',
        title: 'Service catalog',
        icon: 'layers',
        // D11-1: front-desk staff read the price list (read-only); service.manage edits it.
        anyOf: ['service.manage', 'appointment.view'],
        wave: 2,
      },
      {
        id: 'staff',
        label: 'Team & users',
        title: 'Team & permissions',
        icon: 'userplus',
        anyOf: ['user.view', 'staff.view'],
        wave: 1,
      },
      {
        id: 'roster',
        label: 'Rosters & leave',
        title: 'Rosters & leave',
        icon: 'clock',
        // FEAT-012 D12-2: also everyone who can request leave (self-service "My roster & leave", the
        // prototype's provider "My schedule") and staff viewers (staff profiles live on this page).
        anyOf: ['roster.manage', 'leave.approve', 'staff.view', 'staff.manage', 'leave.request'],
        wave: 2,
      },
      {
        id: 'resources',
        label: 'Rooms & resources',
        title: 'Rooms & resources',
        icon: 'box',
        // D11-1: front-desk staff see their branch's rooms (read-only); resource.manage edits them.
        anyOf: ['resource.manage', 'appointment.view'],
        wave: 2,
      },
      {
        id: 'branches',
        label: 'Branches',
        title: 'Business branches',
        icon: 'building',
        anyOf: ['branch.manage', 'branch.view'],
        wave: 2,
      },
      {
        id: 'tasks',
        label: 'Tasks & approvals',
        title: 'Tasks & approvals',
        icon: 'task',
        anyOf: ['task.manage', 'task.view_own'],
        wave: 3,
      },
    ],
  },
  {
    label: 'FINANCE & GROWTH',
    items: [
      {
        id: 'payments',
        label: 'Payments & invoices',
        title: 'Payments & invoices',
        icon: 'dollar',
        anyOf: ['payment.record', 'finance.view'],
        wave: 2,
      },
      {
        id: 'packages',
        label: 'Packages & memberships',
        title: 'Packages & memberships',
        icon: 'gift',
        anyOf: ['package.manage', 'package.sell'],
        wave: 3,
      },
      {
        id: 'inventory',
        label: 'Inventory & purchasing',
        title: 'Inventory & procurement',
        icon: 'box',
        anyOf: ['inventory.manage'],
        wave: 3,
      },
      {
        id: 'marketing',
        label: 'Messaging & campaigns',
        title: 'Messaging & campaigns',
        icon: 'message',
        anyOf: ['messaging.manage'],
        wave: 3,
      },
      {
        id: 'campaigns',
        label: 'Email campaigns',
        title: 'Email campaigns',
        icon: 'message',
        anyOf: ['messaging.manage'],
        wave: 3,
      },
      {
        id: 'portal',
        label: 'Customer portal',
        title: 'Customer portal',
        icon: 'users',
        anyOf: ['customer.update'],
        wave: 4,
      },
      {
        id: 'workflows',
        label: 'Workflow automation',
        title: 'Workflow automation',
        icon: 'bolt',
        anyOf: ['workflow.manage'],
        wave: 4,
      },
      {
        id: 'analytics',
        label: 'Reports & analytics',
        title: 'Reports & analytics',
        icon: 'chart',
        anyOf: ['analytics.view'],
        wave: 3,
      },
    ],
  },
  {
    label: 'SETUP & PLATFORM',
    items: [
      {
        id: 'settings',
        label: 'Business settings',
        title: 'Business settings',
        icon: 'settings',
        anyOf: ['settings.manage'],
        wave: 2,
      },
      {
        id: 'data-management',
        label: 'Data management',
        title: 'Data management',
        icon: 'layers',
        anyOf: ['settings.manage'],
        wave: 4,
      },
      {
        id: 'verticals',
        label: 'Industry extensions',
        title: 'Industry extensions',
        icon: 'layers',
        anyOf: ['settings.manage'],
        wave: 4,
      },
      {
        id: 'permissions',
        label: 'Roles & permissions',
        title: 'Permission matrix',
        icon: 'shield',
        anyOf: ['role.view', 'role.manage'],
        wave: 1,
      },
      {
        id: 'integrations',
        label: 'Integrations & API',
        title: 'Integrations & API',
        icon: 'puzzle',
        anyOf: ['settings.manage'],
        wave: 4,
      },
      {
        id: 'subscription',
        label: 'Your subscription',
        title: 'Subscription',
        icon: 'grid' /* prototype used undefined 'credit', which rendered the grid fallback */,
        anyOf: ['settings.manage'],
        wave: 4,
      },
      { id: 'support', label: 'Help & support', title: 'Help & support', icon: 'help', anyOf: [], wave: 4 },
      {
        id: 'audit',
        label: 'Activity & audit',
        title: 'Activity & audit',
        icon: 'shield',
        anyOf: ['audit.view'],
        wave: 1,
      },
    ],
  },
];

/**
 * Returns only the groups/items the viewer may see; groups left empty are removed. Items of modules
 * switched off for this deployment (`./modules.ts`) are removed too. Pure given `enabled`.
 */
export function filterNavigation(
  groups: readonly NavGroup[],
  permissions: ReadonlySet<PermissionCode>,
  enabled: EnabledModules = enabledModules(),
): NavGroup[] {
  return groups
    .map((group) => ({
      label: group.label,
      items: group.items.filter((item) => {
        const owner = moduleForWorkspaceSegment(item.id);
        if (owner && !isModuleEnabled(owner, enabled)) return false;
        return item.anyOf.length === 0 || item.anyOf.some((p) => permissions.has(p));
      }),
    }))
    .filter((group) => group.items.length > 0);
}

export function findNavItem(groups: readonly NavGroup[], id: string): NavItem | undefined {
  for (const group of groups) {
    const item = group.items.find((i) => i.id === id);
    if (item) return item;
  }
  return undefined;
}
