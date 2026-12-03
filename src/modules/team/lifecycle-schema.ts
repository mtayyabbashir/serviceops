import { z } from 'zod';

export const membershipLifecycleSchema = z.object({
  tenant: z.string().regex(/^[a-z0-9-]{2,63}$/),
  membershipId: z.uuid(),
  expectedVersion: z.number().int().nonnegative(),
  status: z.enum(['active', 'suspended', 'deactivated']),
  reason: z.string().trim().min(3).max(250),
});

export function allowedMembershipTransitions(status: string): ('active' | 'suspended' | 'deactivated')[] {
  switch (status) {
    case 'active':
      return ['suspended', 'deactivated'];
    case 'suspended':
      return ['active', 'deactivated'];
    case 'deactivated':
      return ['active'];
    default:
      return [];
  }
}
