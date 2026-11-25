/**
 * Permission catalogue (docs/PERMISSIONS.md §1). Code checks permission codes, never role names.
 * The database seeds the same codes in FEAT-004; a test keeps the two in sync once the seed exists.
 */
export const PERMISSIONS = [
  'appointment.view',
  'appointment.view_own',
  'appointment.create',
  'appointment.update',
  'appointment.cancel',
  'appointment.status.update',
  'availability.view',
  'calendar.view',
  'frontdesk.view',
  'customer.search_minimal',
  'customer.view',
  'customer.create',
  'customer.update',
  'customer.export',
  'customer.delete',
  'payment.record',
  'payment.refund',
  'finance.view',
  'finance.manage',
  'staff.view',
  'staff.manage',
  'roster.manage',
  'leave.request',
  'leave.approve',
  'service.manage',
  'resource.manage',
  'branch.manage',
  'settings.manage',
  'lead.manage',
  'inventory.manage',
  'package.manage',
  'package.sell',
  'messaging.manage',
  'workflow.manage',
  'analytics.view',
  'user.view',
  'user.invite',
  'user.manage',
  'user.suspend',
  'role.view',
  'role.manage',
  'role.assign',
  'audit.view',
  'task.view_own',
  'task.manage',
] as const;

export type PermissionCode = (typeof PERMISSIONS)[number];

/** High-privilege permissions: full view mode only; aal2 required once D-07 is enforced (FEAT-003). */
export const HIGH_PRIVILEGE: ReadonlySet<PermissionCode> = new Set<PermissionCode>([
  'customer.export',
  'customer.delete',
  'payment.refund',
  'finance.manage',
  'branch.manage',
  'settings.manage',
  'messaging.manage',
  'workflow.manage',
  'user.invite',
  'user.manage',
  'user.suspend',
  'role.manage',
  'role.assign',
  'audit.view',
]);

export function isPermissionCode(value: string): value is PermissionCode {
  return (PERMISSIONS as readonly string[]).includes(value);
}

/** Business Admin holds every tenant permission (PERMISSIONS.md §2). Used by the Wave 0 preview only. */
export const BUSINESS_ADMIN_PERMISSIONS: ReadonlySet<PermissionCode> = new Set(PERMISSIONS);
