'use client';
import { useRef, useState, useTransition, type ReactNode } from 'react';
import { packageCommand } from '@/modules/packages/actions';
import { rupeesToPaisa } from '@/modules/payments/schema';

type Op =
  | 'create'
  | 'edit'
  | 'archive'
  | 'sell'
  | 'renew'
  | 'reserve'
  | 'suspend'
  | 'resume'
  | 'cancel'
  | 'refund';
export function PackageForm({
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
  const retry = useRef<{ key: string; payload: string } | null>(null);
  const [done, setDone] = useState(false);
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
            kind: field('kind'),
            serviceIds: data.getAll('serviceIds').map(String),
            sessions: Number(field('sessions')),
            days: Number(field('days')),
            pricePaisa: rupeesToPaisa(field('price')),
          };
        } else if (op === 'sell' || op === 'renew') {
          const [planId, version] = field('plan').split(':');
          payload = {
            ...payload,
            planId,
            version: Number(version),
            branchId: fixed.branchId ?? field('branchId'),
            customerId: fixed.customerId ?? field('customerId'),
            method: field('method'),
            reference: field('reference'),
            confirmed: data.has('confirmed'),
          };
        } else if (op === 'reserve') payload = { ...payload, appointmentId: field('appointmentId') };
        else if (op === 'refund')
          payload = { ...payload, reason: field('reason'), confirmed: data.has('confirmed') };
        if (!['create', 'edit'].includes(op) && !window.confirm(label + '?')) return;
        const serialized = JSON.stringify(payload);
        const key = retry.current?.payload === serialized ? retry.current.key : crypto.randomUUID();
        retry.current = { key, payload: serialized };
        start(async () => {
          try {
            const result = await packageCommand({ tenant, key, payload });
            setMessage(result.ok ? 'Saved.' : (result.error ?? 'Unable to save.'));
            if (result.ok) {
              retry.current = null;
              if (op === 'create' || op === 'sell') form.reset();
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
