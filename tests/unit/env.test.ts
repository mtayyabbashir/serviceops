import { describe, expect, it } from 'vitest';
import { parsePublicEnv } from '@/lib/env/public';
import { parseEmailEnv } from '@/lib/env/email';
import { parseServerEnv } from '@/lib/env/server';

const SECRET = 'sb_secret_xxxxxxxxxxxxxxxxxxxxxxxx';

describe('environment contract', () => {
  const pub = {
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_xxxxxxxxxxxxxxxxxxxx',
    NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
  };
  it('accepts a valid public configuration', () => {
    expect(parsePublicEnv(pub).NEXT_PUBLIC_APP_URL).toBe('http://localhost:3000');
  });
  it('names the invalid variable but never echoes values', () => {
    const secretLike = 'not-a-url-but-sensitive-value';
    expect(() => parsePublicEnv({ ...pub, NEXT_PUBLIC_SUPABASE_URL: secretLike })).toThrow(
      /NEXT_PUBLIC_SUPABASE_URL/,
    );
    try {
      parsePublicEnv({ ...pub, NEXT_PUBLIC_SUPABASE_URL: secretLike });
    } catch (e) {
      expect(String(e)).not.toContain(secretLike);
    }
  });
  it('applies development defaults', () => {
    const env = parseServerEnv({ SUPABASE_SECRET_KEY: SECRET });
    expect(env.INVITATION_TTL_HOURS).toBe(168);
    expect(parseEmailEnv({}).EMAIL_PROVIDER).toBe('mailpit');
  });
  it('keeps email misconfiguration out of the server environment (FEAT-007 MN-2)', () => {
    // Sign-in uses the admin client, which parses the server environment: bad email settings must not break it.
    const bad = { SUPABASE_SECRET_KEY: SECRET, NODE_ENV: 'production', EMAIL_PROVIDER: 'smtp' };
    expect(parseServerEnv(bad).SUPABASE_SECRET_KEY).toBe(SECRET);
    expect(() => parseEmailEnv(bad)).toThrow(/EMAIL_PROVIDER/);
  });
  it('rejects unknown email providers', () => {
    expect(() => parseEmailEnv({ EMAIL_PROVIDER: 'smtp' })).toThrow(/EMAIL_PROVIDER/);
  });
  it('requires EMAIL_PROVIDER explicitly in production', () => {
    expect(() => parseEmailEnv({ NODE_ENV: 'production' })).toThrow(/EMAIL_PROVIDER/);
    expect(parseEmailEnv({ NODE_ENV: 'production', EMAIL_PROVIDER: 'console' }).EMAIL_PROVIDER).toBe(
      'console',
    );
  });
  it('requires RESEND_API_KEY when the provider is resend', () => {
    expect(() => parseEmailEnv({ EMAIL_PROVIDER: 'resend' })).toThrow(/RESEND_API_KEY/);
  });
  it('refuses a bare * in the allow-list; allowing everyone is a separate switch (MN-3)', () => {
    expect(() => parseEmailEnv({ EMAIL_ALLOWED_RECIPIENTS: '*@resend.dev, *' })).toThrow(
      /EMAIL_ALLOWED_RECIPIENTS/,
    );
    expect(parseEmailEnv({ EMAIL_ALLOW_ALL_RECIPIENTS: 'true' }).EMAIL_ALLOW_ALL_RECIPIENTS).toBe(true);
    expect(parseEmailEnv({}).EMAIL_ALLOW_ALL_RECIPIENTS).toBe(false);
    expect(() => parseEmailEnv({ EMAIL_ALLOW_ALL_RECIPIENTS: 'yes' })).toThrow(/EMAIL_ALLOW_ALL_RECIPIENTS/);
  });
});
