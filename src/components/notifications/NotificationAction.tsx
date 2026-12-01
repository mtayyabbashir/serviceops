'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { updateNotification } from '@/modules/notifications/actions';
import type { NotificationPayload } from '@/modules/notifications/schema';

export function NotificationAction({
  tenant,
  payload,
  label,
}: {
  tenant: string;
  payload: NotificationPayload;
  label: string;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  const router = useRouter();
  return (
    <span>
      <button
        className="btn sm"
        type="button"
        disabled={pending}
        onClick={() => {
          start(async () => {
            try {
              const result = await updateNotification({ tenant, payload });
              setError(result.ok ? '' : (result.error ?? 'Unable to update.'));
              if (result.ok) {
                router.refresh();
                window.dispatchEvent(new Event('serviceops:notifications'));
              }
            } catch {
              setError('Request interrupted. Try again.');
            }
          });
        }}
      >
        {pending ? 'Saving…' : label}
      </button>
      {error ? <span role="alert">{error}</span> : null}
    </span>
  );
}
