import { describe, expect, it } from 'vitest';
import { parsePublicEnv } from '@/lib/env/public';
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
    expect(env.EMAIL_PROVIDER).toBe('mailpit');
    expect(env.INVITATION_TTL_HOURS).toBe(168);
  });
  it('rejects unknown email providers', () => {
    expect(() => parseServerEnv({ SUPABASE_SECRET_KEY: SECRET, EMAIL_PROVIDER: 'smtp' })).toThrow(
      /EMAIL_PROVIDER/,
    );
  });
  it('requires EMAIL_PROVIDER explicitly in production', () => {
    expect(() => parseServerEnv({ NODE_ENV: 'production', SUPABASE_SECRET_KEY: SECRET })).toThrow(
      /EMAIL_PROVIDER/,
    );
    expect(
      parseServerEnv({ NODE_ENV: 'production', SUPABASE_SECRET_KEY: SECRET, EMAIL_PROVIDER: 'console' })
        .EMAIL_PROVIDER,
    ).toBe('console');
  });
  it('requires RESEND_API_KEY when the provider is resend', () => {
    expect(() => parseServerEnv({ SUPABASE_SECRET_KEY: SECRET, EMAIL_PROVIDER: 'resend' })).toThrow(
      /RESEND_API_KEY/,
    );
  });
});
