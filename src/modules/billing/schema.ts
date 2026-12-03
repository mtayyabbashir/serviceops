import { z } from 'zod';
export const planCodes = ['starter', 'growth', 'enterprise'] as const;
export const features = [
  'crm',
  'inventory',
  'packages',
  'tasks',
  'reports',
  'messaging',
  'workflows',
] as const;
export const cycles = ['monthly', 'annual'] as const;
export const methods = ['bank_transfer', 'cash', 'card', 'jazzcash', 'easypaisa', 'other'] as const;
const id = z.uuid();
const version = z.number().int().positive();
const target = { tenantId: id, version };
const price = (max: number) => z.number().int().min(1).max(max);
export const billingInput = z.object({
  key: id,
  payload: z.discriminatedUnion('op', [
    z.object({
      op: z.literal('plan_save'),
      code: z.enum(planCodes),
      name: z.string().trim().min(1).max(100),
      monthlyPaisa: price(1000000000),
      annualPaisa: price(12000000000),
      branchLimit: price(1000),
      memberLimit: price(10000),
      staffLimit: price(10000),
      bookingLimit: price(1000000),
      features: z.array(z.enum(features)).max(7),
      active: z.boolean(),
      version: z.number().int().nonnegative(),
    }),
    z.object({
      op: z.literal('enroll'),
      tenantId: id,
      plan: z.enum(planCodes),
      cycle: z.enum(cycles),
      trialDays: price(90),
    }),
    z.object({
      op: z.literal('issue'),
      ...target,
      plan: z.union([z.enum(planCodes), z.literal('')]),
      cycle: z.union([z.enum(cycles), z.literal('')]),
    }),
    z.object({
      op: z.literal('settle'),
      ...target,
      invoiceId: id,
      amountPaisa: price(12000000000),
      method: z.enum(methods),
      reference: z.string().trim().min(3).max(120),
      confirmed: z.literal(true),
    }),
    z.object({ op: z.literal('void'), ...target, invoiceId: id }),
    z.object({ op: z.enum(['cancel_at_end', 'resume_renewal']), ...target }),
    z.object({ op: z.enum(['suspend', 'reactivate']), ...target, reason: z.string().trim().min(5).max(250) }),
  ]),
});
export const changeInput = z.object({
  slug: z.string().regex(/^[a-z0-9-]{2,63}$/),
  plan: z.enum(planCodes),
  cycle: z.enum(cycles),
  version,
});
export const planSchema = z.object({
  code: z.enum(planCodes),
  name: z.string(),
  monthly_paisa: z.number(),
  annual_paisa: z.number(),
  branch_limit: z.number(),
  member_limit: z.number(),
  staff_limit: z.number(),
  monthly_booking_limit: z.number(),
  features: z.array(z.string()),
  active: z.boolean(),
  version: z.number(),
});
const managedOwner = z.object({
  managed: z.literal(true),
  business: z.string(),
  subscription: z
    .object({
      tenant_id: z.string(),
      plan_code: z.string(),
      cycle: z.string(),
      state: z.string(),
      snapshot: planSchema,
      period_start: z.string(),
      period_end: z.string(),
      grace_until: z.string(),
      cancel_at_end: z.boolean(),
      requested_plan: z.string().nullable(),
      requested_cycle: z.string().nullable(),
      version: z.number(),
    })
    .nullish(),
  usage: z.object({ branches: z.number(), members: z.number(), staff: z.number(), bookings: z.number() }),
  plans: z.array(planSchema),
  invoices: z.array(
    z.object({
      id: z.string(),
      plan_code: z.string(),
      cycle: z.string(),
      amount_paisa: z.number(),
      status: z.string(),
      issued_at: z.string(),
      due_at: z.string(),
      paid_at: z.string().nullable(),
    }),
  ),
});
export const ownerSchema = z.discriminatedUnion('managed', [
  managedOwner,
  z.object({
    managed: z.literal(false),
    business: z.string(),
    subscription: z
      .unknown()
      .optional()
      .transform(() => null),
    usage: z.object({ branches: z.number(), members: z.number(), staff: z.number(), bookings: z.number() }),
    plans: z.array(planSchema),
    invoices: z.array(
      z.object({
        id: z.string(),
        plan_code: z.string(),
        cycle: z.string(),
        amount_paisa: z.number(),
        status: z.string(),
        issued_at: z.string(),
        due_at: z.string(),
        paid_at: z.string().nullable(),
      }),
    ),
  }),
]);
export const summarySchema = z.object({
  managed: z.number(),
  trials: z.number(),
  past_due: z.number(),
  mrr_paisa: z.number(),
  outstanding_paisa: z.number(),
  collected_paisa: z.number(),
});
export const money = (n: number) =>
  new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR' }).format(n / 100);
export const local = (s: string) => new Date(s).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' });
