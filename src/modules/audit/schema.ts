import { z } from 'zod';
import { AUDIT_CATEGORY_IDS } from './labels';

export const PAGE_SIZE = 50;
export const EXPORT_MAX_ROWS = 10_000;

/** Accepted date range for filters (review m2: Postgres rejects year 0; nothing is older than 2000). */
export const MIN_DATE = '2000-01-01';
export const MAX_DATE = '2100-12-31';

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => v >= MIN_DATE && v <= MAX_DATE)
  .refine(
    (v) =>
      !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v),
  );

/** Actor filter: a member id, or the "system" / "platform" pseudo-actors. */
const actor = z.union([z.uuid(), z.enum(['system', 'platform'])]);
const cursor = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);

/** Filters shared by the list page (URL search params) and the export action. Invalid values are dropped. */
export const auditFilterSchema = z
  .object({
    from: isoDate.optional().catch(undefined),
    to: isoDate.optional().catch(undefined),
    category: z.enum(AUDIT_CATEGORY_IDS).optional().catch(undefined),
    outcome: z.enum(['success', 'denied', 'failure']).optional().catch(undefined),
    actor: actor.optional().catch(undefined),
    q: z
      .string()
      .trim()
      .max(100)
      .optional()
      .catch(undefined)
      .transform((v) => v || undefined),
  })
  .transform((f) => (f.from && f.to && f.to < f.from ? { ...f, from: f.to, to: f.from } : f));

export type AuditFilters = z.infer<typeof auditFilterSchema>;

export const auditPageSchema = z.object({
  before: cursor.optional().catch(undefined),
  after: cursor.optional().catch(undefined),
});

/** Reads one value per key from Next.js searchParams (arrays: first value). */
export function firstValues(params: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    const value = Array.isArray(v) ? v[0] : v;
    if (typeof value === 'string' && value !== '') out[k] = value;
  }
  return out;
}

export const exportInputSchema = z.object({
  tenant: z.string().regex(/^[a-z0-9-]{2,63}$/),
  filters: z.record(z.string(), z.string()).default({}),
});
