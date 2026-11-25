import { z } from 'zod';

/**
 * Business settings (FEAT-010). The database enforces the same rules (CHECK constraint
 * `tenants_settings_valid` and `public.update_business_settings`); tests/unit/settings-schema.test.ts
 * keeps SETTINGS_KEYS identical to the SQL key list. Keys are snake_case, as stored.
 */
export const SETTINGS_KEYS = [
  'default_opens_at',
  'default_closes_at',
  'slot_minutes',
  'cancel_hours',
  'lead_hours',
  'deposit_percent',
  'require_deposit',
  'allow_online',
  'send_reminders',
  'notifications',
  'default_daily_capacity',
  'max_extra_patients',
  'allow_extended_shifts',
] as const;

export const SLOT_MINUTES = [10, 15, 20, 30, 45, 60] as const;
export const MAX_NOTICE_HOURS = 168;
export const MAX_EXTRA_PATIENTS = 30; // BR-WF-04

/** Healthcare businesses get the medical capacity controls (prototype `isMedical()`). */
const MEDICAL_INDUSTRIES = new Set([
  'dental clinic',
  'aesthetic clinic',
  'physiotherapy',
  'medical clinic',
  'diagnostic centre',
  'healthcare',
]);
export function isMedicalIndustry(industry: string): boolean {
  return MEDICAL_INDUSTRIES.has(industry.trim().toLowerCase());
}

const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const time = z.string().regex(HHMM, 'Enter a time as HH:MM.');
const wholeHours = (label: string) =>
  z
    .number({ error: `${label} must be a number.` })
    .int(`${label} must be a whole number of hours.`)
    .min(0, `${label} can’t be negative.`)
    .max(MAX_NOTICE_HOURS, `${label} can be at most ${MAX_NOTICE_HOURS} hours (7 days).`);

const settingsObject = z
  .object({
    default_opens_at: time,
    default_closes_at: time,
    slot_minutes: z
      .number()
      .refine(
        (v) => (SLOT_MINUTES as readonly number[]).includes(v),
        'Choose one of the offered slot sizes.',
      ),
    cancel_hours: wholeHours('Cancellation notice'),
    lead_hours: wholeHours('Booking lead time'),
    deposit_percent: z
      .number({ error: 'Deposit must be a number.' })
      .int('Deposit must be a whole percentage.')
      .min(0, 'Deposit can’t be negative.')
      .max(100, 'Deposit can be at most 100%.'),
    require_deposit: z.boolean(),
    allow_online: z.boolean(),
    send_reminders: z.boolean(),
    notifications: z.boolean(),
    default_daily_capacity: z
      .number({ error: 'Daily capacity must be a number.' })
      .int('Daily capacity must be a whole number.')
      .min(1, 'Daily capacity must be at least 1.')
      .max(100, 'Daily capacity can be at most 100.'),
    max_extra_patients: z
      .number({ error: 'Additional patients must be a number.' })
      .int('Additional patients must be a whole number.')
      .min(0, 'Additional patients can’t be negative.')
      .max(MAX_EXTRA_PATIENTS, `Additional patients must be between 0 and ${MAX_EXTRA_PATIENTS}.`),
    allow_extended_shifts: z.boolean(),
  })
  .strict();

/** A complete settings object, as saved by the settings page (unknown keys are refused). */
export const tenantSettingsSchema = settingsObject
  .refine((s) => s.default_closes_at > s.default_opens_at, {
    path: ['default_closes_at'],
    message: 'Closing time must be after opening time.',
  })
  .refine((s) => !s.require_deposit || s.deposit_percent >= 1, {
    path: ['deposit_percent'],
    message: 'Enter a deposit percentage (at least 1%) when a deposit is required.',
  });

export type TenantSettings = z.infer<typeof settingsObject>;

/** Values used for keys a business has not saved yet (prototype defaults for a new business). */
export const DEFAULT_SETTINGS: TenantSettings = {
  default_opens_at: '09:00',
  default_closes_at: '20:00',
  slot_minutes: 30,
  cancel_hours: 12,
  lead_hours: 1,
  deposit_percent: 0,
  require_deposit: false,
  allow_online: true,
  send_reminders: true,
  notifications: true,
  default_daily_capacity: 10,
  max_extra_patients: 5,
  allow_extended_shifts: false,
};

/**
 * Stored settings → complete typed settings. The database only accepts valid keys, but a key that
 * fails to parse (for example after a future migration) falls back to its default instead of breaking
 * every page that reads settings.
 */
export function resolveSettings(stored: unknown): TenantSettings {
  const result: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    const shape = settingsObject.shape;
    for (const key of SETTINGS_KEYS) {
      const value = (stored as Record<string, unknown>)[key];
      if (value !== undefined && shape[key].safeParse(value).success) result[key] = value;
    }
  }
  const parsed = tenantSettingsSchema.safeParse(result);
  return parsed.success ? parsed.data : { ...DEFAULT_SETTINGS };
}

// Business profile -------------------------------------------------------------------------------------
const PHONE = /^[0-9+()\- ]{6,20}$/;
const EMAIL = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/;

const optionalText = (max: number, pattern: RegExp | null, message: string) =>
  z
    .string()
    .max(max + 50)
    .transform((v) => v.trim())
    .refine(
      (v) => v === '' || ((!pattern || pattern.test(v)) && v.length <= max && !CONTROL.test(v)),
      message,
    )
    .transform((v) => (v === '' ? null : v));

const lineText = (min: number, max: number, label: string) =>
  z
    .string()
    .max(max + 50)
    .refine((v) => !CONTROL.test(v), `${label} contains characters that aren’t allowed.`)
    .transform((v) => v.replace(/\s+/g, ' ').trim())
    .pipe(
      z
        .string()
        .min(min, `${label} must be at least ${min} characters.`)
        .max(max, `${label} is too long (${max} characters at most).`),
    );

/** Names that could pass for the platform itself (review finding 5, D10-13). */
export function isReservedBusinessName(name: string): boolean {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .includes('serviceops');
}

export const businessProfileSchema = z.object({
  name: lineText(2, 120, 'Business name').refine(
    (v) => !isReservedBusinessName(v),
    'This name is reserved. Choose a name that doesn’t include “ServiceOps”.',
  ),
  contactPhone: optionalText(20, PHONE, 'Enter a valid phone number (digits, spaces, + ( ) -).'),
  contactEmail: optionalText(254, EMAIL, 'Enter a valid email address.'),
  address: optionalText(300, null, 'Address is too long (300 characters at most).').refine(
    (v) => v === null || v.length >= 3,
    'Address must be at least 3 characters.',
  ),
});

// Branches ----------------------------------------------------------------------------------------------
export const branchSchema = z
  .object({
    name: lineText(2, 120, 'Branch name'),
    city: lineText(2, 80, 'City'),
    address: optionalText(300, null, 'Address is too long (300 characters at most).'),
    phone: optionalText(20, PHONE, 'Enter a valid phone number (digits, spaces, + ( ) -).'),
    opensAt: time,
    closesAt: time,
    status: z.enum(['active', 'suspended']),
  })
  .refine((b) => b.closesAt > b.opensAt, {
    path: ['closesAt'],
    message: 'Closing time must be after opening time.', // BR-WF-06
  });

export type BranchInput = z.input<typeof branchSchema>;

/** `time` column value ("09:00:00") → form value ("09:00"). */
export function toHhmm(value: string): string {
  return value.slice(0, 5);
}
