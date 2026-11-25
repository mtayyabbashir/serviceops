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
