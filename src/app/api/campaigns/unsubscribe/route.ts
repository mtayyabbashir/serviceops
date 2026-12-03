import { z } from 'zod';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};
const page = (body: string, status = 200) =>
  new Response(
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ServiceOps marketing preferences</title></head><body><main><h1>Marketing email preferences</h1>' +
      body +
      '</main></body></html>',
    { headers, status },
  );

export async function GET(request: Request) {
  const token = z.uuid().safeParse(new URL(request.url).searchParams.get('token'));
  if (!token.success) return page('<p>This link is invalid.</p>', 400);
  // GET has no side effects: automated email link scanners must not withdraw consent.
  return page(
    '<p>Stop marketing emails from this business.</p><form method="post" action="/api/campaigns/unsubscribe"><input type="hidden" name="token" value="' +
      encodeURIComponent(token.data) +
      '"><button type="submit">Unsubscribe</button></form>',
  );
}

export async function POST(request: Request) {
  try {
    if (Number(request.headers.get('content-length') ?? '0') > 4096)
      return page('<p>Invalid request.</p>', 413);
    const raw = await request.text();
    if (raw.length > 4096) return page('<p>Invalid request.</p>', 413);
    const token = z.uuid().safeParse(new URLSearchParams(raw).get('token'));
    if (!token.success) return page('<p>Invalid request.</p>', 400);
    const { error } = await createSupabaseAdminClient().rpc('campaign_unsubscribe', { p_token: token.data });
    if (error) throw new Error('unsubscribe failed');
    return page(
      '<p>Your request has been processed. No further marketing emails will be sent for a matching active link.</p>',
    );
  } catch {
    return page('<p>Unable to process your request. Please try again.</p>', 503);
  }
}
