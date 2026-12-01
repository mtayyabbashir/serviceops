'use client';

import { useRef, useState, useTransition, type ReactNode } from 'react';
import { crmCommand } from '@/modules/crm/actions';
import { rupeesToPaisa } from '@/modules/payments/schema';

type Op =
  | 'initialize'
  | 'create'
  | 'edit'
  | 'stage_create'
  | 'stage_edit'
  | 'stage_archive'
  | 'move'
  | 'lose'
  | 'archive'
  | 'reactivate'
  | 'convert'
  | 'book'
  | 'activity'
  | 'followup'
  | 'finish_followup';

export function CrmForm({
  tenant,
  op,
  label,
  fixed = {},
  children,
}: {
  tenant: string;
  op: Op;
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
        let payload: Record<string, unknown> = { op, ...fixed };
        if (op === 'create' || op === 'edit') {
          payload = {
            ...payload,
            name: field('name'),
            phone: field('phone'),
            email: field('email'),
            source: field('source'),
            branchId: field('branchId'),
            assigneeId: field('assigneeId'),
            stageId: field('stageId'),
            valuePaisa: rupeesToPaisa(field('value')),
            probability: Number(field('probability')),
          };
        } else if (op === 'stage_create' || op === 'stage_edit') {
          payload = { ...payload, name: field('name'), position: Number(field('position')) };
        } else if (op === 'move') payload.stageId = field('stageId');
        else if (op === 'lose') payload.reason = field('reason');
        else if (op === 'convert') payload.customerId = field('customerId');
        else if (op === 'activity') payload = { ...payload, kind: field('kind'), body: field('body') };
        else if (op === 'followup')
          payload = { ...payload, title: field('title'), dueAt: field('dueAt') + ':00+05:00' };
        else if (op === 'book')
          payload = {
            ...payload,
            branchId: field('branchId'),
            serviceId: field('serviceId'),
            staffId: field('staffId'),
            startsAt: field('startsAt') + ':00+05:00',
          };
        if (
          ['lose', 'archive', 'stage_archive', 'convert', 'book'].includes(op) &&
          !window.confirm(label + '?')
        )
          return;
        const serialized = JSON.stringify(payload);
        const key = retry.current?.payload === serialized ? retry.current.key : crypto.randomUUID();
        retry.current = { key, payload: serialized };
        start(async () => {
          try {
            const result = await crmCommand({ tenant, key, payload });
            setMessage(result.ok ? 'Saved.' : (result.error ?? 'Unable to save.'));
            if (result.ok) {
              retry.current = null;
              if (['create', 'activity', 'followup', 'stage_create'].includes(op)) form.reset();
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
