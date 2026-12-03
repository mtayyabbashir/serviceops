'use client';

import { useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { campaignCommand } from '@/modules/campaigns/actions';

type Operation =
  | 'template_create'
  | 'template_edit'
  | 'template_archive'
  | 'create'
  | 'edit'
  | 'schedule'
  | 'cancel'
  | 'consent';

export function CampaignForm({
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
  const retry = useRef<{ key: string; payload: string } | null>(null);
  const router = useRouter();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const field = (name: string) => String(data.get(name) ?? '');
        const payload: Record<string, unknown> = { op, ...fixed };
        if (op === 'template_create' || op === 'template_edit')
          Object.assign(payload, { name: field('name'), subject: field('subject'), body: field('body') });
        if (op === 'create' || op === 'edit')
          Object.assign(payload, {
            name: field('name'),
            templateId: field('templateId'),
            segment: field('segment'),
            branchId: field('branchId'),
          });
        if (op === 'schedule')
          Object.assign(payload, {
            scheduledAt: field('scheduledAt') + ':00+05:00',
            confirmed: data.has('confirmed'),
          });
        if (op === 'consent')
          Object.assign(payload, {
            customerId: field('customerId'),
            optedIn: field('choice') === 'grant',
            source: field('choice') === 'grant' ? field('source') : 'withdrawal',
            confirmed: data.has('confirmed'),
          });
        if (
          ['schedule', 'cancel', 'consent', 'template_archive'].includes(op) &&
          !window.confirm(label + '?')
        )
          return;
        const serialized = JSON.stringify(payload);
        const key = retry.current?.payload === serialized ? retry.current.key : crypto.randomUUID();
        retry.current = { key, payload: serialized };
        start(async () => {
          try {
            const result = await campaignCommand({ tenant, key, payload });
            setMessage(result.ok ? 'Saved.' : (result.error ?? 'Unable to save.'));
            if (result.ok) {
              retry.current = null;
              if (['create', 'template_create', 'consent'].includes(op)) form.reset();
              router.refresh();
            }
          } catch {
            setMessage('Request interrupted. Retry with the same values.');
          }
        });
      }}
    >
      <fieldset disabled={pending}>
        {children}
        <button type="submit" className="btn primary">
          {pending ? 'Saving…' : label}
        </button>
      </fieldset>
      <p role="status">{message}</p>
    </form>
  );
}
