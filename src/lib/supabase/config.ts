import { parsePublicEnv } from '@/lib/env/public';

/**
 * Public Supabase configuration. NEXT_PUBLIC_* values must be referenced literally so Next.js can
 * inline them into the browser bundle.
 */
export function supabasePublicConfig() {
  return parsePublicEnv({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  });
}

/**
 * Session cookies are httpOnly (AUTHENTICATION.md §3, threat T3): page scripts can't read them, so an
 * XSS bug can't steal a session. All authentication runs server-side, so no browser client needs them.
 */
export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production' && !process.env.NEXT_PUBLIC_APP_URL?.startsWith('http://'),
  path: '/',
};
