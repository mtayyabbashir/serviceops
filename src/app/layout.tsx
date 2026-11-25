import type { Metadata, Viewport } from 'next';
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

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ToastProvider>{children}</ToastProvider>
        <div id="modal-root" />
      </body>
    </html>
  );
}
