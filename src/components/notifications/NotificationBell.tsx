'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/Icon';

export function NotificationBell({ base }: { base: string }) {
  const pathname = usePathname();
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    async function refresh() {
      if (document.visibilityState === 'hidden') return;
      try {
        const res = await fetch(base + '/notifications/count', {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data: unknown = await res.json();
        if (
          alive &&
          res.ok &&
          data &&
          typeof data === 'object' &&
          'count' in data &&
          typeof data.count === 'number'
        )
          setCount(data.count);
        else if (alive) setCount(null);
      } catch {
        if (alive) setCount(null);
      }
    }
    void refresh();
    const interval = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('serviceops:notifications', refresh);
    return () => {
      alive = false;
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('serviceops:notifications', refresh);
    };
  }, [base, pathname]);
  return (
    <Link
      className="head-icon"
      href={base + '/notifications'}
      aria-label={count === null ? 'Notifications' : 'Notifications, ' + count + ' unread'}
      title="Notification Centre"
      style={{ position: 'relative' }}
    >
      <Icon name="bell" size={17} />
      {count !== null && count > 0 ? (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: -3,
            right: -4,
            background: '#b42318',
            color: '#fff',
            borderRadius: 12,
            fontSize: 10,
            lineHeight: '16px',
            minWidth: 16,
            padding: '0 3px',
            textAlign: 'center',
          }}
        >
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
    </Link>
  );
}
