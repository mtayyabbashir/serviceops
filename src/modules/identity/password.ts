import { z } from 'zod';

/**
 * Password policy (BR-ID-10, AUTHENTICATION.md §5): 10–72 characters (bcrypt uses at most 72 bytes),
 * not the account email. Supabase Auth enforces its own minimum too.
 */
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX_BYTES = 72;

export function passwordProblems(password: string, email?: string): string[] {
  const problems: string[] = [];
  if (password.length < PASSWORD_MIN) problems.push(`Use at least ${PASSWORD_MIN} characters.`);
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES)
    problems.push('Use at most 72 characters.');
  if (email && password.trim().toLowerCase() === email.trim().toLowerCase())
    problems.push('Don’t use your email address as your password.');
  if (/^\s|\s$/.test(password)) problems.push('Don’t start or end with a space.');
  return problems;
}

export const newPasswordSchema = z
  .object({ password: z.string().max(200), confirm: z.string().max(200) })
  .refine((v) => v.password === v.confirm, { message: 'The passwords don’t match.', path: ['confirm'] });
