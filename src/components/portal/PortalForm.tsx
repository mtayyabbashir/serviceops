'use client';

import { useActionState, useState, useRef, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { runPortalCommand } from '@/modules/portal/actions';

type State = { ok?: boolean; message?: string };
export function PortalForm({
  action,
  label,
  children,
}: {
  action: (state: State, data: FormData) => Promise<State>;
  label: string;
  children: ReactNode;
}) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <form action={submit}>
      <fieldset disabled={pending} className="form-grid">
        {children}
        <button className="btn primary" type="submit">
          {pending ? 'Please wait…' : label}
        </button>
      </fieldset>
      {state.message ? (
        <div className={(state.ok ? 'info-box' : 'alert-strip') + ' portal-status'} role="status">
          {state.message}
        </div>
      ) : null}
    </form>
  );
}

export function BookingAction({
  slug,
  op,
  fixed,
  children,
  label,
}: {
  slug: string;
  op: 'book' | 'cancel' | 'reschedule' | 'profile';
  fixed?: Record<string, string | number>;
  children?: ReactNode;
  label: string;
}) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState('');
  const [ok, setOk] = useState(false);
  const retry = useRef<{ data: string; key: string } | null>(null);
  const router = useRouter();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const payload = {
          op,
          ...fixed,
          ...(op === 'book' || op === 'reschedule' ? { startsAt: String(data.get('startsAt') ?? '') } : {}),
          ...(op === 'profile' ? { name: String(data.get('name') ?? '') } : {}),
        };
        if (op !== 'profile' && !window.confirm(label + '?')) return;
        const serialized = JSON.stringify(payload);
        const key = retry.current?.data === serialized ? retry.current.key : crypto.randomUUID();
        retry.current = { data: serialized, key };
        start(async () => {
          try {
            const result = await runPortalCommand(slug, key, payload);
            setMessage(result.message ?? '');
            setOk(Boolean(result.ok));
            if (result.ok) {
              retry.current = null;
              router.refresh();
            }
          } catch {
            setOk(false);
            setMessage('Request interrupted. Retry with the same values.');
          }
        });
      }}
    >
      <fieldset disabled={pending}>
        {children}
        <button className="btn primary" type="submit">
          {pending ? 'Saving…' : label}
        </button>
      </fieldset>
      {message ? (
        <div className={(ok ? 'info-box' : 'alert-strip') + ' portal-status'} role="status">
          {message}
        </div>
      ) : null}
    </form>
  );
}
