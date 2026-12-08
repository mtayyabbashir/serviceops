/**
 * Human-readable labels for every audit action recorded by the product (FEAT-009, FR-009-04).
 * tests/unit/audit.test.ts scans the code for recorded actions and fails when one is missing here.
 * Pure module: safe for server and client code.
 */

export const AUDIT_CATEGORIES = [
  { id: 'signin', label: 'Sign-in & security', prefixes: ['auth.', 'access.'] },
  { id: 'roles', label: 'Roles & permissions', prefixes: ['role.'] },
  { id: 'team', label: 'Team & invitations', prefixes: ['member.', 'membership.', 'invitation.', 'user.'] },
  { id: 'settings', label: 'Settings', prefixes: ['settings.', 'tenant.', 'branch.', 'industry.'] },
  { id: 'catalog', label: 'Services & resources', prefixes: ['service.', 'resource.'] },
  { id: 'customers', label: 'Customers', prefixes: ['customer.'] },
  { id: 'appointments', label: 'Appointments & front desk', prefixes: ['appointment.'] },
  { id: 'payments', label: 'Payments', prefixes: ['payment.'] },
  { id: 'email', label: 'Email delivery', prefixes: ['email.'] },
  { id: 'workforce', label: 'Staff, rosters & leave', prefixes: ['staff.', 'roster.', 'leave.'] },
  { id: 'platform', label: 'Platform', prefixes: ['platform.', 'system.'] },
  { id: 'inventory', label: 'Inventory & procurement', prefixes: ['inventory.'] },
  { id: 'packages', label: 'Packages & memberships', prefixes: ['package.'] },
  { id: 'crm', label: 'CRM & sales', prefixes: ['lead.'] },
  { id: 'tasks', label: 'Tasks & approvals', prefixes: ['task.'] },
  { id: 'whatsapp', label: 'WhatsApp', prefixes: ['whatsapp.'] },
  { id: 'campaigns', label: 'Campaigns', prefixes: ['campaign.'] },
  { id: 'portal', label: 'Customer portal', prefixes: ['portal.'] },
  { id: 'workflows', label: 'Workflow automation', prefixes: ['workflow.'] },
  { id: 'support', label: 'Helpdesk', prefixes: ['support.'] },
  { id: 'data', label: 'Data management', prefixes: ['data.'] },
  { id: 'integrations', label: 'Integrations', prefixes: ['integration.'] },
  { id: 'reports', label: 'Reports', prefixes: ['report.'] },
  { id: 'audit', label: 'Audit log', prefixes: ['audit.'] },
] as const;

export type AuditCategoryId = (typeof AUDIT_CATEGORIES)[number]['id'];
export const AUDIT_CATEGORY_IDS = AUDIT_CATEGORIES.map((c) => c.id) as [
  AuditCategoryId,
  ...AuditCategoryId[],
];

export const ACTION_LABELS: Readonly<Record<string, string>> = {
  // Sign-in & security (FEAT-003)
  'auth.login': 'Signed in',
  'auth.logout': 'Signed out',
  'auth.password.change': 'Changed password',
  'auth.password.recovery_requested': 'Requested a password reset',
  'auth.password.recovery_verified': 'Opened a password reset link',
  'auth.password.reset': 'Reset password',
  'auth.password.session_revocation': 'Failed to end other sessions after a password reset',
  'auth.email.change_verified': 'Confirmed a new email address',
  'auth.mfa.enroll': 'Set up two-step verification',
  'auth.mfa.verify': 'Completed two-step verification',
  'auth.mfa.remove': 'Removed two-step verification',
  'auth.invitation.account_created': 'Account created from an invitation',
  'auth.onboarding.password_set': 'Set a password after accepting an invitation',
  // Refused attempts (FEAT-004, FEAT-008, FEAT-009, FEAT-010)
  'access.role_change.denied': 'Role change refused',
  'access.role_status.denied': 'Role archive/restore refused',
  'access.platform_tenant.denied': 'Platform change to a business refused',
  'access.audit_export.denied': 'Audit log export refused',
  'access.settings_change.denied': 'Business settings change refused',
  'access.branch_change.denied': 'Branch change refused',
  'access.invitation_accept.denied': 'Invitation opened with a different account',
  'access.customer_export.denied': 'Customer export refused',
  'access.customer_erase.denied': 'Customer data erasure refused',
  'access.customer_search.denied': 'Customer search refused',
  // Email (FEAT-007)
  'email.delivery.failed': 'Email could not be delivered',
  'email.webhook.rejected': 'Email provider notification rejected',
  'email.address.erased': 'Email address erased (privacy request)',
  // Team & invitations (FEAT-006)
  'invitation.created': 'Invited a team member',
  'invitation.resent': 'Resent an invitation',
  'invitation.revoked': 'Revoked an invitation',
  'invitation.expired': 'Invitation expired',
  'invitation.accepted': 'Accepted an invitation',
  'invitation.accept_denied': 'Invitation acceptance refused',
  'invitation.create_denied': 'Invitation refused',
  'invitation.resend_denied': 'Invitation resend refused',
  'invitation.revoke_denied': 'Invitation revoke refused',
  // Services & resources (FEAT-011)
  'service.created': 'Created a service',
  'service.updated': 'Updated a service',
  'service.archived': 'Archived a service',
  'service.restored': 'Restored a service',
  'service.deleted': 'Deleted a service',
  'resource.created': 'Created a resource',
  'resource.updated': 'Updated a resource',
  'resource.retired': 'Retired a resource',
  'resource.restored': 'Brought a resource back into use',
  'resource.deleted': 'Deleted a resource',
  // Roles & permissions (FEAT-004)
  'role.created': 'Created a role',
  'role.updated': 'Updated a role',
  'role.archived': 'Archived a role',
  'role.restored': 'Restored a role',
  // Customers (FEAT-013)
  'customer.searched': 'Searched customers (booking lookup)',
  'customer.created': 'Added a customer',
  'customer.create_matched': 'Customer already on record (number checked while adding)',
  'customer.updated': 'Updated a customer',
  'customer.archived': 'Archived a customer',
  'customer.restored': 'Restored a customer',
  'customer.anonymised': 'Erased a customer’s personal data',
  'customer.exported': 'Exported customers',
  // Appointment and payment events (FEAT-014, FEAT-016)
  'appointment.created': 'Created an appointment',
  'appointment.status_changed': 'Changed appointment status',
  'appointment.rescheduled': 'Moved an appointment',
  'access.membership_status.changed': 'Changed team member access status',
  'access.member_roles.changed': 'Changed a team member’s roles',
  'access.member_roles.change_denied': 'Team member role change refused',
  'payment.refunded': 'Recorded an authorized payment refund',
  'payment.cash_day_closed': 'Recorded a daily cash reconciliation',
  'inventory.changed': 'Changed inventory or purchase order',
  'package.changed': 'Changed package or membership',
  'lead.changed': 'Changed lead or sales pipeline',
  'task.changed': 'Changed task or approval',
  'report.schedule_changed': 'Changed scheduled report',
  'whatsapp.changed': 'Changed WhatsApp settings or consent',
  'campaign.changed': 'Changed campaign, template or marketing consent',
  'portal.admin_changed': 'Changed customer portal settings or identity review',
  'portal.registered': 'Registered customer portal account',
  'portal.checkout_requested': 'Submitted customer payment request',
  'portal.checkout_reviewed': 'Reviewed customer payment request',
  'portal.phone_verified': 'Verified customer mobile number',
  'portal.changed': 'Customer portal operation',
  'workflow.changed': 'Changed workflow rule or execution decision',
  'workflow.executed': 'Executed workflow action',
  'platform.billing.changed': 'Changed SaaS billing or recorded a verified payment',
  'platform.billing.requested': 'Requested a subscription change',
  'integration.changed': 'Changed API credential or webhook',
  'support.created': 'Created support ticket',
  'support.reply': 'Replied to support ticket',
  'support.internal_note': 'Added private support note',
  'support.assigned': 'Assigned support ticket',
  'support.priority_changed': 'Changed support priority',
  'support.status_changed': 'Changed support status',
  'support.reopened': 'Reopened support ticket',
  'support.rated': 'Rated support service',
  'support.escalated': 'Escalated support ticket',
  'support.response_sla_breached': 'First response SLA breached',
  'support.resolution_sla_breached': 'Resolution SLA breached',
  'support.agent_save': 'Changed support agent grant',
  'support.sla_save': 'Updated support SLA',
  'support.article_save': 'Saved knowledge article',
  'support.article_status': 'Changed knowledge article status',
  'industry.configure': 'Configured industry pack',
  'industry.service_rule': 'Changed industry service rule',
  'industry.check': 'Changed appointment preparation confirmation',
  'data.imported': 'Imported customer batch',
  'data.retention_configured': 'Configured retention review policy',
  'payment.recorded': 'Recorded an appointment payment',
  // Business settings & branches (FEAT-010)
  'settings.updated': 'Updated business settings',
  'branch.created': 'Added a branch',
  'branch.updated': 'Updated a branch',
  'branch.suspended': 'Suspended a branch',
  'branch.reactivated': 'Reactivated a branch',
  // Staff, rosters & leave (FEAT-012)
  'staff.profile.created': 'Created a staff profile',
  'staff.profile.updated': 'Updated a staff profile',
  'roster.hours.updated': 'Changed regular weekly hours',
  'roster.exception.created': 'Published a date-specific roster',
  'roster.exception.updated': 'Changed a date-specific roster',
  'roster.exception.deleted': 'Removed a date-specific roster',
  'leave.requested': 'Requested leave',
  'leave.approved': 'Approved leave',
  'leave.rejected': 'Rejected leave',
  'leave.cancelled': 'Cancelled leave',
  // Platform (FEAT-002, FEAT-008)
  'system.seeded': 'Local data seeded',
  'platform.admin.bootstrapped': 'Platform administrator set up',
  'platform.tenant.updated': 'Business updated by the platform team',
  'platform.tenant.created': 'New business onboarded',
  'platform.demo_user.created': 'Staging test user provisioned',
  // Audit (FEAT-009)
  'audit.exported': 'Exported the activity log',
};

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Label for an action; unknown actions get a readable fallback built from the code. */
export function actionLabel(action: string): string {
  return (
    ACTION_LABELS[action] ??
    titleCase(
      action
        .split('.')
        .map((p) => p.replace(/_/g, ' '))
        .join(' · '),
    )
  );
}

export function categoryOf(action: string): (typeof AUDIT_CATEGORIES)[number] | null {
  return AUDIT_CATEGORIES.find((c) => c.prefixes.some((p) => action.startsWith(p))) ?? null;
}

export function categoryPrefixes(id: AuditCategoryId): string[] {
  return [...(AUDIT_CATEGORIES.find((c) => c.id === id)?.prefixes ?? [])];
}

/** Action codes whose label contains the search text (so people can search for "signed in"). */
export function actionsMatchingLabel(query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return Object.entries(ACTION_LABELS)
    .filter(([, label]) => label.toLowerCase().includes(q))
    .map(([code]) => code);
}

export const OUTCOME_LABELS = { success: 'Success', denied: 'Refused', failure: 'Failed' } as const;
export type AuditOutcome = keyof typeof OUTCOME_LABELS;
