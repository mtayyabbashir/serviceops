// One-time bootstrap of the FIRST platform admin (FEAT-008a, docs/AUTHENTICATION.md §7).
//
//   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SECRET_KEY=... APP_URL=https://app.example \
//     pnpm bootstrap:platform-admin --email owner@yourdomain [--confirm-host <ref>.supabase.co]
//
// - Reads the project URL and secret key from the SHELL ENVIRONMENT only (never from files in the repo),
//   and never prints them.
// - Refuses a secret stored in a NEXT_PUBLIC_ variable. Shows the target host and requires it to be typed back (or passed with --confirm-host).
// - Refuses if an active platform admin already exists (checked again inside the database, atomically).
// - Creates the user without a password (or reuses an existing one) and sends a password-setup email,
//   so no password is ever handled here. The person must enrol two-step verification on first sign-in.
import { createInterface } from 'node:readline/promises';
import { createClient } from '@supabase/supabase-js';

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}
function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

const email = (arg('email') ?? '').trim().toLowerCase();
const url = process.env.SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY;
const appUrl = (process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '');

if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail('Pass a valid --email.');
if (!url || !secret) fail('Set SUPABASE_URL and SUPABASE_SECRET_KEY in the shell environment.');
if (/^NEXT_PUBLIC_/.test(Object.keys(process.env).find((k) => process.env[k] === secret) ?? ''))
  fail('The secret key must not be stored in a NEXT_PUBLIC_ variable.');
let host;
try {
  host = new URL(url).host;
} catch {
  fail('SUPABASE_URL is not a valid URL.');
}

console.log(`Target Supabase project: ${host}`);
console.log(`First platform admin:    ${email}`);
let confirmed = arg('confirm-host');
if (!confirmed) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  confirmed = (await rl.question('Type the project host to confirm: ')).trim();
  rl.close();
}
if (confirmed !== host) fail('Host not confirmed. Nothing was changed.');

const admin = createClient(url, secret, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

// Fast, friendly pre-check (the database function re-checks under a lock).
const existing = await admin.from('platform_admins').select('user_id').is('revoked_at', null).limit(1);
if (existing.error) fail(`Could not read platform admins (${existing.error.code ?? 'error'}).`);
if (existing.data.length > 0) fail('A platform admin already exists. Add more admins from the console.');

async function findUser(address) {
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) fail(`Could not list users (${error.code ?? 'error'}).`);
    const hit = data.users.find((u) => u.email?.toLowerCase() === address);
    if (hit) return hit;
    if (data.users.length < 200) return null;
  }
  fail('Too many users to search; contact engineering.');
}

let user = await findUser(email);
let createdHere = false;
if (!user) {
  const created = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (created.error) fail(`Could not create the user (${created.error.code ?? 'error'}).`);
  user = created.data.user;
  createdHere = true;
  console.log('✔ Created the user (no password set).');
} else {
  console.log('✔ Found the existing user.');
}

const granted = await admin.rpc('bootstrap_platform_admin', { p_user_id: user.id });
if (granted.error) {
  // Don't leave a passwordless account behind if this run created it (review m4).
  if (createdHere) await admin.auth.admin.deleteUser(user.id).catch(() => {});
  fail(
    granted.error.message === 'platform_admin_exists'
      ? 'A platform admin already exists. Nothing was changed.'
      : `Could not grant platform admin (${granted.error.code ?? 'error'}).`,
  );
}
console.log('✔ Granted platform admin (audited as platform.admin.bootstrapped).');

// The recovery email template builds its link from the project's Site URL; APP_URL is optional and
// only used as a redirect hint by projects without a custom template.
const reset = await admin.auth.resetPasswordForEmail(
  email,
  /^https?:\/\//.test(appUrl) ? { redirectTo: `${appUrl}/auth/confirm?next=/reset-password` } : {},
);
if (reset.error) {
  console.warn(
    `! The grant succeeded, but the password-setup email failed (${reset.error.code ?? 'error'}). ` +
      'Use "Forgot password" on the sign-in page.',
  );
  process.exit(0);
}
console.log('✔ Sent a password-setup email. Two-step verification is required on first sign-in.');
