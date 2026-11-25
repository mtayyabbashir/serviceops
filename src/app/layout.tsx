import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { ToastProvider } from '@/components/ui/Toast';
import '@/styles/prototype.css';
import '@/styles/app.css';

export const metadata: Metadata = {
  title: { default: 'ServiceOps — Enterprise operations workspace', template: '%s · ServiceOps' },
  description: 'ServiceOps Enterprise: multi-business appointment and service operations.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#132335', width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Reading request headers makes every page render per request, so Next.js can apply the CSP nonce
  // that proxy.ts sets (FR-003-10).
  await headers();
  return (
    <html lang="en">
      <body>
        <ToastProvider>{children}</ToastProvider>
        <div id="modal-root" />
      </body>
    </html>
  );
}
