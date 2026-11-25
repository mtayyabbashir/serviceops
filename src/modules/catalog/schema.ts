import { z } from 'zod';
import { MAX_PRICE_PAISA, parseRupeesToPaisa } from './money';

/** Service and resource rules shared by the forms and the Server Actions (the database re-checks all). */
export const SERVICE_LIMITS = {
  durationMin: 5,
  durationMax: 600,
  bufferMax: 120,
  step: 5,
  nameMax: 80,
  categoryMax: 40,
  descriptionMax: 500,
  resourceNameMax: 60,
  capacityMax: 50,
  notesMax: 500,
} as const;

/** Resource types offered by the prototype's editors; businesses may add their own. */
export const STANDARD_RESOURCE_TYPES = ['Chair', 'Room', 'Laser', 'Station', 'Court', 'Bay', 'Equipment'];

export const SERVICE_STATUSES = ['active', 'archived'] as const;
export const RESOURCE_STATUSES = ['active', 'maintenance', 'retired'] as const;

const slug = z.string().regex(/^[a-z0-9-]{2,63}$/);
const uuid = z.uuid();
const singleLine = (min: number, max: number, label: string) =>
  z
    .string()
    .max(max * 4)
    .transform((v) => v.replace(/\s+/g, ' ').trim())
    .pipe(
      z
        .string()
        .min(min, `${label} must contain at least ${min} characters.`)
        .max(max, `${label} is too long (${max} characters at most).`)
        // No control or invisible/bidi formatting characters (look-alike names; review m1).
        .regex(/^[^\p{Cc}\p{Cf}]*$/u, `${label} contains characters that aren’t allowed.`),
    );

/** Multi-line text: line breaks and tabs allowed; other control and invisible characters are not. */
const multiline = (max: number, label: string) =>
  z
    .string()
    .max(max * 4)
    .trim()
    .max(max, `${label} is too long (${max} characters at most).`)
    .regex(
      /^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\p{Cf}]*$/u,
      `${label} contains characters that aren’t allowed.`,
    );

const minutes = (min: number, max: number, label: string) =>
  z.coerce
    .number({ error: `Enter the ${label} in minutes.` })
    .int(`Enter the ${label} in whole minutes.`)
    .min(min, `The ${label} must be at least ${min} minutes.`)
    .max(max, `The ${label} can be at most ${max} minutes.`)
    .refine((n) => n % SERVICE_LIMITS.step === 0, `The ${label} must be in steps of 5 minutes.`);

const rupees = (label: string, optional: boolean) =>
  z
    .string()
    .max(30)
    .transform((v, ctx) => {
      if (optional && v.trim() === '') return null;
      const paisa = parseRupeesToPaisa(v);
      if (paisa === null) {
        ctx.addIssue({
          code: 'custom',
          message: `Enter the ${label} in rupees, with at most 2 decimals (for example 2500 or 2500.50).`,
        });
        return z.NEVER;
      }
      if (paisa > MAX_PRICE_PAISA) {
        ctx.addIssue({ code: 'custom', message: `The ${label} can be at most Rs 10,000,000.` });
        return z.NEVER;
      }
      return paisa;
    });

export const saveServiceSchema = z
  .object({
    tenant: slug,
    serviceId: uuid.nullable(),
    version: z.number().int().positive().nullable(),
    name: singleLine(2, SERVICE_LIMITS.nameMax, 'Service name'),
    category: singleLine(2, SERVICE_LIMITS.categoryMax, 'Category'),
    description: multiline(SERVICE_LIMITS.descriptionMax, 'Description'),
    durationMinutes: minutes(SERVICE_LIMITS.durationMin, SERVICE_LIMITS.durationMax, 'duration'),
    bufferBeforeMinutes: minutes(0, SERVICE_LIMITS.bufferMax, 'preparation buffer'),
    bufferAfterMinutes: minutes(0, SERVICE_LIMITS.bufferMax, 'cleanup buffer'),
    price: rupees('price', false),
    deposit: rupees('deposit', true),
    onlineBookable: z.boolean(),
    status: z.enum(SERVICE_STATUSES),
    branchIds: z.array(uuid).min(1, 'Choose at least one branch that offers this service.').max(100),
    resourceTypes: z.array(singleLine(2, 40, 'Resource type')).max(5),
  })
  .refine((v) => v.deposit === null || v.deposit === 0 || (v.price !== null && v.deposit <= v.price), {
    message: 'The deposit can’t be more than the price.',
    path: ['deposit'],
  });
export type SaveServiceInput = z.input<typeof saveServiceSchema>;

export const saveResourceSchema = z.object({
  tenant: slug,
  resourceId: uuid.nullable(),
  version: z.number().int().positive().nullable(),
  branchId: uuid,
  name: singleLine(2, SERVICE_LIMITS.resourceNameMax, 'Resource name'),
  resourceType: singleLine(2, 40, 'Resource type'),
  capacity: z.coerce
    .number({ error: 'Enter the capacity.' })
    .int('Capacity must be a whole number.')
    .min(1, 'Capacity must be at least 1.')
    .max(SERVICE_LIMITS.capacityMax, `Capacity can be at most ${SERVICE_LIMITS.capacityMax}.`),
  status: z.enum(RESOURCE_STATUSES),
  notes: multiline(SERVICE_LIMITS.notesMax, 'Notes'),
});
export type SaveResourceInput = z.input<typeof saveResourceSchema>;

export const removeSchema = z.object({
  tenant: slug,
  id: uuid,
  version: z.number().int().positive(),
});
