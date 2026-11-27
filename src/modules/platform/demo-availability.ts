import 'server-only';

/** Test accounts can only be created on the isolated staging hostname with an explicit flag. */
export function demoUsersEnabled(): boolean {
  return (
    process.env.ALLOW_STAGING_DEMO_USERS === 'true' &&
    process.env.NEXT_PUBLIC_APP_URL === 'https://serviceops-staging.vercel.app'
  );
}
