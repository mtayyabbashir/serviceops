import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE_OPTIONS } from '@/lib/supabase/config';
import { isPathDisabled } from '@/modules/access/modules';

/**
 * Next.js 16 proxy (Node runtime). For every page request it:
 *  1. builds a per-request nonce Content-Security-Policy (FR-003-10),
 *  2. refreshes the Supabase session cookies (official @supabase/ssr pattern with getClaims()),
 *  3. sends signed-out visitors of /app to /login?next=… (FR-003-01),
 *  4. remembers the last workspace slug (non-sensitive; never trusted for access).
 * Pages, Server Actions and RLS still check access themselves; this is only the first gate.
 */
export async function proxy(request: NextRequest) {
  // Modules switched off for this deployment (pilot scope, src/modules/access/modules.ts): their
  // pages, server-action posts and API routes do not exist.
  if (isPathDisabled(request.nextUrl.pathname)) {
    return new NextResponse('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
  }
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = contentSecurityPolicy(nonce);

  const withNonce = () => {
    const headers = new Headers(request.headers);
    headers.set('x-nonce', nonce);
    headers.set('content-security-policy', csp);
    // Lets server layouts know the current path (used for the admin MFA gate); not used for access.
    headers.set('x-pathname', request.nextUrl.pathname);
    return headers;
  };
  let response = NextResponse.next({ request: { headers: withNonce() } });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookieOptions: SESSION_COOKIE_OPTIONS,
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = NextResponse.next({ request: { headers: withNonce() } });
          for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
          for (const [key, value] of Object.entries(headers ?? {})) response.headers.set(key, value);
        },
      },
    },
  );

  // Do not run code between creating the client and getClaims() (session refresh).
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const { pathname, search } = request.nextUrl;

  const protectedArea = ['/app', '/platform'].some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (!signedIn && protectedArea) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    url.searchParams.set('next', `${pathname}${search}`);
    return finalize(redirectKeepingCookies(url, response), csp);
  }
  if (signedIn && pathname === '/login') {
    const url = request.nextUrl.clone();
    url.pathname = '/app';
    url.search = '';
    return finalize(redirectKeepingCookies(url, response), csp);
  }

  const slug = /^\/app\/([a-z0-9-]{3,48})(?:\/|$)/.exec(pathname)?.[1];
  if (signedIn && slug) {
    response.cookies.set('so_last_ws', slug, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps(request),
      path: '/',
      maxAge: 60 * 60 * 24 * 90,
    });
  }
  return finalize(response, csp);
}

function redirectKeepingCookies(url: URL, from: NextResponse) {
  const redirect = NextResponse.redirect(url);
  for (const cookie of from.cookies.getAll()) redirect.cookies.set(cookie);
  return redirect;
}

function finalize(response: NextResponse, csp: string) {
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

function isHttps(request: NextRequest) {
  return request.nextUrl.protocol === 'https:';
}

function contentSecurityPolicy(nonce: string) {
  const dev = process.env.NODE_ENV !== 'production';
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const supabaseWs = supabase.replace(/^http/, 'ws');
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    // React and Next.js set inline style attributes; styles cannot execute script.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ${supabase} ${supabaseWs}`.trim(),
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    ...(process.env.VERCEL_ENV === 'production' ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
};
