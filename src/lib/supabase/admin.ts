import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { parseServerEnv } from '@/lib/env/server';
import type { Database } from './database.types';
import { supabasePublicConfig } from './config';

/**
 * PRIVILEGED client (secret key, bypasses RLS). Server-only. Use ONLY for the operations listed in
 * docs/PERMISSIONS.md "Privileged operations" (auth rate limiting and audit, email outbox and webhooks, …).
 */
export function createSupabaseAdminClient() {
  const { NEXT_PUBLIC_SUPABASE_URL } = supabasePublicConfig();
  const { SUPABASE_SECRET_KEY } = parseServerEnv(process.env);
  return createClient<Database>(NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
