'use client';

import { useRef, useState, useTransition, type ReactNode } from 'react';
import { taskCommand } from '@/modules/tasks/actions';

type Operation =
  | 'create'
  | 'edit'
  | 'start'
  | 'submit'
  | 'approve'
  | 'reject'
  | 'cancel'
  | 'reopen'
  | 'comment';

export function TaskForm({
  tenant,
  op,
  label,
  fixed = {},
  children,
}: {
  tenant: string;
  op: Operation;
  label: string;
  fixed?: Record<string, string | number>;
  children?: ReactNode;
}) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState('');
  const [done, setDone] = useState(false);
  const retry = useRef<{ key: string; payload: string } | null>(null);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const field = (name: string) => String(data.get(name) ?? '');
        const payload: Record<string, unknown> = { op, ...fixed, note: field('note') };
        if (op === 'create' || op === 'edit') {
          Object.assign(payload, {
            title: field('title'),
            description: field('description'),
            assigneeId: field('assigneeId'),
            priority: field('priority'),
            dueAt: field('dueAt') + ':00+05:00',
            requiresApproval: data.has('requiresApproval'),
          });
        }
        if (['approve', 'reject', 'cancel', 'reopen', 'submit'].includes(op) && !window.confirm(label + '?'))
          return;
        const serialized = JSON.stringify(payload);
        const key = retry.current?.payload === serialized ? retry.current.key : crypto.randomUUID();
        retry.current = { key, payload: serialized };
        start(async () => {
          try {
            const result = await taskCommand({ tenant, key, payload });
            setMessage(result.ok ? 'Saved.' : (result.error ?? 'Unable to save.'));
            if (result.ok) {
              retry.current = null;
              if (op === 'create' || op === 'comment') form.reset();
              else setDone(true);
            }
          } catch {
            setMessage('Request interrupted. Retry with the same values.');
          }
        });
      }}
    >
      <fieldset disabled={pending || done}>
        {children}
        <button className="btn primary" type="submit">
          {pending ? 'Saving…' : label}
        </button>
      </fieldset>
      <p role="status">{message}</p>
    </form>
  );
}
