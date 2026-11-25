import { z } from 'zod';

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/;
const CONTROL_EXCEPT_NEWLINE =
  /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/;

const name = (label: string) =>
  z
    .string()
    .max(200)
    .transform((v) => v.replace(/\s+/g, ' ').trim())
    .pipe(
      z
        .string()
        .min(1, `Enter the ${label}.`)
        .max(80, `The ${label} can be at most 80 characters.`)
        .refine((v) => !CONTROL.test(v), `The ${label} contains characters that aren’t allowed.`),
    );

/** Invite dialog (USER_ONBOARDING §2). The database re-validates everything. */
export const inviteSchema = z.object({
  tenant: z.string().regex(/^[a-z0-9-]{2,63}$/),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email('Enter a valid email address.').max(254, 'Enter a valid email address.')),
  firstName: name('first name'),
  lastName: name('last name'),
  roleId: z.uuid('Choose a role.'),
  branchId: z.uuid().nullable(),
  message: z
    .string()
    .max(2000)
    .transform((v) => v.replace(/\r\n?/g, '\n').trim())
    .pipe(
      z
        .string()
        .max(500, 'The personal message can be at most 500 characters.')
        .refine(
          (v) => !CONTROL_EXCEPT_NEWLINE.test(v),
          'The message contains characters that aren’t allowed.',
        ),
    ),
});
export type InviteInput = z.input<typeof inviteSchema>;

export const invitationIdSchema = z.object({
  tenant: z.string().regex(/^[a-z0-9-]{2,63}$/),
  invitationId: z.uuid(),
});

/** Set-password step after a new person accepted (AUTHENTICATION.md §1 `/onboarding/password`). */
export const onboardingSchema = z
  .object({
    firstName: name('first name'),
    lastName: name('last name'),
    password: z.string().max(200),
    confirm: z.string().max(200),
    next: z.string().max(512).optional(),
  })
  .refine((v) => v.password === v.confirm, { message: 'The passwords don’t match.', path: ['confirm'] });
