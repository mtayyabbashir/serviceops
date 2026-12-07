import { z } from 'zod';

/**
 * FEAT-005 change roles: the desired (role, branch) assignments among those the viewer manages.
 * Assignments the viewer cannot remove are kept by the database whatever is sent.
 */
export const memberRolesSchema = z.object({
  tenant: z.string().regex(/^[a-z0-9-]{2,63}$/),
  membershipId: z.uuid(),
  expectedVersion: z.number().int().nonnegative(),
  assignments: z
    .array(z.object({ roleId: z.uuid(), branchId: z.uuid().nullable() }))
    .max(10, 'Choose at most 10 roles.'),
});

/** User-facing text for change_member_roles results (never reveals more than the refusal key). */
export const MEMBER_ROLE_MESSAGES: Record<string, string> = {
  conflict: 'This member was changed by someone else. Refresh and try again.',
  self: 'You can’t change your own roles. Ask another administrator.',
  last_admin: 'The business must keep at least one active Business Admin.',
  invalid_role: 'One of the roles is no longer available. Refresh and try again.',
  invalid_branch: 'Choose an active branch for each branch role.',
  branch_not_covered: 'You can only assign roles at branches you manage.',
  role_not_delegable: 'You can only assign or remove roles whose permissions you hold yourself.',
  rate_limited: 'Too many changes. Try again later.',
  no_roles: 'Choose at least one role.',
  invalid_input: 'Check the selected roles and try again.',
  forbidden: 'Change denied. Verify your access and two-step verification.',
};
