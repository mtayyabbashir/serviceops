import { z } from 'zod';

/**
 * "Onboard new business" wizard (FEAT-008b, prototype `onboardWizard()`): validation shared by the dialog
 * (per step) and the server action. `provision_tenant` re-validates everything in the database.
 */

/** Prototype INDUSTRIES (the database accepts the same list: private.onboarding_industries()). */
export const INDUSTRIES = [
  'Dental Clinic',
  'Aesthetic Clinic',
  'Physiotherapy',
  'Salon & Spa',
  'Fitness Studio',
  'Consultancy',
  'Automotive',
  'Sports Facility',
  'Education',
  'Photography',
  'Other',
] as const;

/** Prototype "Requires resource" options; '' = none. */
export const RESOURCE_TYPES = ['Room', 'Chair', 'Laser', 'Station', 'Court', 'Bay', 'Equipment'] as const;

/** Prototype PLANS with their monthly price in PKR (labels only; billing is out of scope). */
export const PLANS = [
  ['starter', 'Starter', 4900],
  ['growth', 'Growth', 12900],
  ['enterprise', 'Enterprise', 29900],
] as const;

const CONTROL = /[\u0000-\u001f\u007f-\u009f­؜᠎​-‏‪-‮⁠-⁯﻿]/;
const PHONE = /^[0-9+()\- ]{6,20}$/;
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

const line = (label: string, min: number, max: number) =>
  z
    .string()
    .max(max * 4)
    .transform((v) => v.replace(/\s+/g, ' ').trim())
    .pipe(
      z
        .string()
        .min(min, min <= 1 ? `Enter the ${label}.` : `The ${label} needs at least ${min} characters.`)
        .max(max, `The ${label} can be at most ${max} characters.`)
        .refine((v) => !CONTROL.test(v), `The ${label} contains characters that aren’t allowed.`),
    );

const optionalPhone = z
  .string()
  .max(40)
  .transform((v) => v.trim())
  .refine((v) => v === '' || PHONE.test(v), 'Enter a valid phone number (digits, spaces, + ( ) -).');

/** Names that could pass for the platform itself are reserved (D10-13, same rule as the database). */
export function isReservedBusinessName(name: string): boolean {
  return name
    .replace(/[^A-Za-z0-9]/g, '')
    .toLowerCase()
    .includes('serviceops');
}

export const identitySchema = z.object({
  name: line('business name', 2, 120).refine(
    (v) => !isReservedBusinessName(v),
    'This name is reserved. Choose the business’s own name.',
  ),
  industry: z.enum(INDUSTRIES, 'Choose an industry.'),
  owner: line('owner’s name', 1, 161).refine((v) => {
    const { first, last } = splitOwnerName(v);
    return first.length <= 80 && (last?.length ?? 0) <= 80;
  }, 'First and last name can be at most 80 characters each.'),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email('Enter a valid email address.').max(254, 'Enter a valid email address.')),
  phone: optionalPhone,
});

export const operationsSchema = z
  .object({
    branch: line('branch name', 2, 120),
    city: line('city', 2, 80),
    address: z
      .string()
      .max(1200)
      .transform((v) => v.trim())
      .pipe(
        z
          .string()
          .max(300, 'The address can be at most 300 characters.')
          .refine((v) => !CONTROL.test(v), 'The address contains characters that aren’t allowed.'),
      ),
    plan: z.enum(['starter', 'growth', 'enterprise'], 'Choose a plan.'),
    open: z.string().regex(TIME, 'Enter an opening time.'),
    close: z.string().regex(TIME, 'Enter a closing time.'),
  })
  .refine((v) => v.close > v.open, {
    path: ['close'],
    message: 'Closing time must be after opening time.',
  });

export const starterSchema = z.discriminatedUnion('createService', [
  z.object({
    createService: z.literal(true),
    serviceName: line('service name', 2, 80),
    serviceDuration: z.coerce
      .number('Enter the duration in minutes.')
      .int('Use whole minutes.')
      .min(5, 'At least 5 minutes.')
      .max(600, 'At most 600 minutes.')
      .refine((v) => v % 5 === 0, 'Use steps of 5 minutes.'),
    servicePrice: z.coerce
      .number('Enter a price.')
      .min(0, 'The price can’t be negative.')
      .max(10_000_000, 'At most Rs 10,000,000.')
      .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Use at most two decimals.'),
    resourceType: z.enum(['', ...RESOURCE_TYPES]),
  }),
  z.object({
    createService: z.literal(false),
    resourceType: z.enum(['', ...RESOURCE_TYPES]),
  }),
]);

export const provisionSchema = z.object({
  requestId: z.uuid(),
  identity: identitySchema,
  operations: operationsSchema,
  starter: starterSchema,
});
export type ProvisionInput = z.input<typeof provisionSchema>;

/** First word is the first name, the rest the last name (invitation prefill; the owner can change it). */
export function splitOwnerName(full: string): { first: string; last: string | null } {
  const parts = full.replace(/\s+/g, ' ').trim().split(' ');
  const first = parts[0] ?? '';
  const last = parts.slice(1).join(' ');
  return { first, last: last || null };
}

/** Rupees (as typed in the wizard) to paisa, the database's money unit (BR-PY-07). */
export function rupeesToPaisa(rupees: number): number {
  return Math.round(rupees * 100);
}

export const resendOwnerSchema = z.object({ tenantId: z.uuid() });
