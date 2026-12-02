import { z } from 'zod';

export const emailOnlySchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
});

export const recoveryCodeSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});

/** token_hash links carry an opaque hash; accept only the characters Supabase emits. */
export const confirmLinkSchema = z.object({
  token_hash: z
    .string()
    .min(16)
    .max(512)
    .regex(/^[A-Za-z0-9_\-.]+$/),
  type: z.enum(['recovery', 'email_change']),
});

export const RECOVERY_MESSAGES = {
  sent: 'If an account exists for that email, a reset email has been requested. Check your inbox and spam folder.',
  requestLimited:
    'Too many reset requests. No new email was requested. Please try again when the timer ends (within one hour).',
  requestCooldown:
    'No new email was requested. Please wait one minute before resending, or enter your latest unused six-digit code.',
  invalidEmail: 'Enter a valid email address.',
  rateLimited: 'Too many requests. Please wait a while and try again.',
  invalidCode: 'That code is incorrect or has expired. Request a new one if needed.',
  linkInvalid: 'This link is invalid, expired or has already been used.',
  unavailable: 'This is temporarily unavailable. Please try again shortly.',
} as const;
