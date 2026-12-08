import type { NextConfig } from 'next';
import { assertValidModulesSetting } from './src/modules/access/modules';

// D-15: a typo in SERVICEOPS_MODULES fails the build instead of shipping.
assertValidModulesSetting(process.env.SERVICEOPS_MODULES);

const isProductionDeployment = process.env.VERCEL_ENV === 'production';

// Baseline security headers. The nonce-based Content-Security-Policy is added with proxy.ts in FEAT-003.
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  ...(isProductionDeployment
    ? [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' }]
    : []),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
