import { BUSINESS_ADMIN_PERMISSIONS } from '@/modules/access/permissions';

/**
 * Wave 0 only: a fixed, data-free preview context so the shell can be reviewed before authentication
 * exists. Names are the prototype's fictional demo business. Replaced by the authenticated session and
 * tenant membership in FEAT-002/FEAT-003. Grants no access to anything (there is no data yet).
 */
export const PREVIEW_TENANT_SLUG = 'preview';

export const previewContext = {
  tenant: {
    slug: PREVIEW_TENANT_SLUG,
    name: 'Elmwood Dental Studio',
    logo: 'ED',
    industry: 'Dental Clinic',
    plan: 'Growth',
  },
  user: { name: 'Hassan Malik', roleLabel: 'Business Admin' },
  permissions: BUSINESS_ADMIN_PERMISSIONS,
} as const;
