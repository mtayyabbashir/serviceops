'use client';
import { createBrowserClient } from '@supabase/ssr';
import type { Database } from './database.types';

/** Browser client (session cookies are managed by @supabase/ssr; nothing goes to localStorage). */
export function createSupabaseBrowserClient() {
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
}
