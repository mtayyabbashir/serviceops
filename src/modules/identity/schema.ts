import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z.string().min(1).max(200),
  next: z.string().max(512).optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;

/** User-facing messages. Identical for unknown email and wrong password (BR-ID-09). */
export const LOGIN_MESSAGES = {
  invalidInput: 'Enter your email address and password.',
  invalidCredentials: 'Email or password is incorrect.',
  rateLimited: 'Too many sign-in attempts. Please wait a few minutes and try again.',
  unavailable: 'Sign-in is temporarily unavailable. Please try again shortly.',
} as const;
