/**
 * A password may be set without the current password only right after an email recovery
 * verification (Supabase records the method in the JWT `amr` claim). AUTHENTICATION.md §4.
 */
export const RECOVERY_WINDOW_SECONDS = 15 * 60;

interface AmrEntry {
  method?: string;
  timestamp?: number;
}

export function isRecentRecovery(
  claims: Record<string, unknown> | null | undefined,
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  const amr = Array.isArray(claims?.amr) ? (claims.amr as AmrEntry[]) : [];
  return amr.some(
    (e) =>
      (e.method === 'recovery' || e.method === 'otp') &&
      typeof e.timestamp === 'number' &&
      nowSeconds - e.timestamp <= RECOVERY_WINDOW_SECONDS,
  );
}
