/**
 * Server-side input validation for the customer actions (Zod). Mirrors the database checks in the
 * FEAT-013 migration, which remain the authority.
 */
import { z } from 'zod';
import { normalizePkPhone, searchQueryKind } from './phone';
import { CUSTOMER_SEGMENTS } from './types';

const slug = z.string().regex(/^[a-z0-9-]{2,63}$/);
const uuid = z.uuid();

export const NAME_MAX = 120;
export const NOTES_MAX = 2000;
export const TAG_MAX = 30;
export const TAGS_MAX = 10;

// No control characters (they break CSV/terminal output and are never part of a name).
const noControl = (v: string) => !/\p{Cc}/u.test(v);

export const nameField = z
  .string()
  .max(500)
  .transform((v) => v.trim().replace(/\s+/g, ' '))
  .pipe(
    z
      .string()
      .min(2, 'Enter the customer’s full name (at least 2 characters).')
      .max(NAME_MAX, 'Name is too long (120 characters at most).')
      .refine(noControl, 'Name contains characters that aren’t allowed.'),
  );

export const phoneField = z
  .string()
  .max(40, 'Enter a valid Pakistani phone number, for example 0300 1234567.')
  .transform((v, ctx) => {
    const e164 = normalizePkPhone(v);
    if (!e164) {
      ctx.addIssue({
        code: 'custom',
        message: 'Enter a valid Pakistani phone number, for example 0300 1234567.',
      });
      return z.NEVER;
    }
    return e164;
  });

export const emailField = z
  .string()
  .max(254, 'Email is too long.')
  .transform((v) => v.trim().toLowerCase())
  .pipe(z.union([z.literal(''), z.email('Enter a valid email address or leave it empty.')]))
  .transform((v) => (v === '' ? null : v));

/** Comma-separated tags from the form → trimmed, de-duplicated list. */
export const tagsField = z
  .string()
  .max(400)
  .transform((v) => [
    ...new Set(
      v
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ])
  .pipe(
    z
      .array(
        z
          .string()
          .max(TAG_MAX, `Each tag can have at most ${TAG_MAX} characters.`)
          .refine(noControl, 'Tags contain characters that aren’t allowed.'),
      )
      .max(TAGS_MAX, `Use at most ${TAGS_MAX} tags.`),
  );

export const notesField = z
  .string()
  .max(NOTES_MAX, `Notes are too long (${NOTES_MAX} characters at most).`)
  .transform((v) => (v.trim() === '' ? null : v.trim()));

const customerFields = {
  name: nameField,
  phone: phoneField,
  email: emailField,
  segment: z.enum(CUSTOMER_SEGMENTS),
  tags: tagsField,
  notes: notesField,
  marketingOptIn: z.boolean(),
  preferredBranchId: uuid.nullable(),
  confirmSharedPhone: z.boolean().default(false),
};

export const createCustomerSchema = z.object({ tenant: slug, ...customerFields });

export const updateCustomerSchema = z.object({
  tenant: slug,
  customerId: uuid,
  version: z.number().int().positive(),
  ...customerFields,
});

/** Inline creation while booking (and Mobile Booking Agents): the prototype's four fields only. */
export const inlineCustomerSchema = z.object({
  tenant: slug,
  name: nameField,
  phone: phoneField,
  email: emailField,
  marketingOptIn: z.boolean(),
  confirmSharedPhone: z.boolean().default(false),
});

export const searchSchema = z.object({
  tenant: slug,
  query: z
    .string()
    .max(60)
    .refine(
      (q) => searchQueryKind(q) !== null,
      'Type at least 4 digits of the phone number or 2 letters of the name.',
    ),
});

export const statusSchema = z.object({
  tenant: slug,
  customerId: uuid,
  version: z.number().int().positive(),
  status: z.enum(['active', 'archived']),
});

export const anonymiseSchema = z.object({
  tenant: slug,
  customerId: uuid,
  version: z.number().int().positive(),
  confirmation: z.literal('ANONYMISE', 'Type ANONYMISE to confirm.'),
});

export const exportSchema = z.object({ tenant: slug, includeArchived: z.boolean() });

export type CreateCustomerInput = z.input<typeof createCustomerSchema>;
export type InlineCustomerInput = z.input<typeof inlineCustomerSchema>;
