'use client';
import { useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { changeIntegration } from '@/modules/integrations/actions';

export function IntegrationForm({
  slug,
  op,
  label,
  fixed = {},
  children,
}: {
  slug: string;
  op: string;
  label: string;
  fixed?: Record<string, unknown>;
  children?: ReactNode;
}) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState('');
  const [secret, setSecret] = useState('');
  const router = useRouter();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        const f = (name: string) => String(data.get(name) ?? '');
        const payload: Record<string, unknown> = { op, ...fixed };
        if (op === 'key_create' || op === 'key_rotate') {
          const days = Number(f('days'));
          if (!Number.isInteger(days) || days < 1 || days > 365) {
            setMessage('Choose an expiry between 1 and 365 days.');
            return;
          }
          Object.assign(payload, {
            expiresAt: new Date(Date.now() + days * 86400000).toISOString(),
            ...(op === 'key_create'
              ? { name: f('name'), branchId: f('branchId'), scopes: data.getAll('scopes') }
              : {}),
          });
        }
        if (op === 'hook_create')
          Object.assign(payload, {
            name: f('name'),
            branchId: f('branchId'),
            destination: f('destination'),
            events: data.getAll('events'),
          });
        if (!window.confirm(label + '?')) return;
        setSecret('');
        start(async () => {
          try {
            const r = await changeIntegration(slug, payload);
            setMessage(r.message);
            if (r.secret) setSecret(r.secret);
            if (r.ok && !r.secret) router.refresh();
          } catch {
            setMessage('Request interrupted. Review the current list before creating another credential.');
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
      {secret ? (
        <div>
          <label>
            One-time credential
            <input className="input" readOnly value={secret} />
          </label>
          <button
            className="btn"
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(secret).then(
                () => setMessage('Copied.'),
                () => setMessage('Copy manually.'),
              );
            }}
          >
            Copy
          </button>
          <button
            className="btn"
            type="button"
            onClick={() => {
              setSecret('');
              router.refresh();
            }}
          >
            Hide and refresh
          </button>
        </div>
      ) : null}
    </form>
  );
}
