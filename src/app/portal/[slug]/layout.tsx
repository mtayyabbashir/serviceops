import type { ReactNode } from 'react';

/** Each portal page renders its own shell: auth pages full-screen, the signed-in portal with a top bar. */
export default function PortalLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
