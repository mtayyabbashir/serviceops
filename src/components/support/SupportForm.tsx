'use client';
import { useState, useRef, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { changeSupport } from '@/modules/support/actions';

export function SupportForm({
  op,
  label,
  fixed = {},
  children,
}: {
  op: string;
  label: string;
  fixed?: Record<string, unknown>;
  children?: ReactNode;
}) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState('');
  const retry = useRef<{ key: string; payload: string } | null>(null);
  const router = useRouter();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        const f = (n: string) => String(data.get(n) ?? '');
        const p: Record<string, unknown> = { op, ...fixed };
        if (op === 'create')
          Object.assign(p, {
            subject: f('subject'),
            category: f('category'),
            priority: f('priority'),
            body: f('body'),
          });
        if (op === 'reply') Object.assign(p, { body: f('body'), internal: fixed.internal === true });
        if (op === 'assign') p.assigneeId = f('assigneeId');
        if (op === 'priority') p.priority = f('priority');
        if (op === 'status') p.status = f('status');
        if (op === 'rate') Object.assign(p, { rating: Number(f('rating')), comment: f('comment') });
        if (op === 'agent_save')
          Object.assign(p, { userId: f('userId'), name: f('name'), active: data.has('active') });
        if (op === 'sla_save')
          Object.assign(p, {
            responseMinutes: Number(f('responseMinutes')),
            resolutionMinutes: Number(f('resolutionMinutes')),
          });
        if (op === 'article_save')
          Object.assign(p, { title: f('title'), category: f('category'), body: f('body') });
        if (!['create', 'reply'].includes(op) && !window.confirm(label + '?')) return;
        const serialized = JSON.stringify(p);
        const key = retry.current?.payload === serialized ? retry.current.key : crypto.randomUUID();
        retry.current = { key, payload: serialized };
        start(async () => {
          try {
            const r = await changeSupport({ key, payload: p });
            setMessage(r.message);
            if (r.ok) {
              retry.current = null;
              if (['create', 'reply'].includes(op)) form.reset();
              router.refresh();
            }
          } catch {
            setMessage('Request interrupted. Retry with the same values.');
          }
        });
      }}
    >
      <fieldset disabled={pending} className="form-grid">
        {children}
        <button className="btn primary" type="submit">
          {pending ? 'Saving…' : label}
        </button>
      </fieldset>
      <p role="status">{message}</p>
    </form>
  );
}
