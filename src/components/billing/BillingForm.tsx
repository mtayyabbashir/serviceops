'use client';
import { useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { billingCommand, requestPlanChange } from '@/modules/billing/actions';

export function BillingForm({
  op,
  label,
  fixed = {},
  children,
}: {
  op: string;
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
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        const f = (name: string) => String(data.get(name) ?? '');
        const p: Record<string, unknown> = { op, ...fixed };
        if (op === 'plan_save')
          Object.assign(p, {
            code: f('code'),
            name: f('name'),
            // Rupees typed with at most two decimals; the server validates whole paisa.
            monthlyPaisa: Math.round(Number(f('monthlyRupees')) * 100),
            annualPaisa: Math.round(Number(f('annualRupees')) * 100),
            branchLimit: Number(f('branchLimit')),
            memberLimit: Number(f('memberLimit')),
            staffLimit: Number(f('staffLimit')),
            bookingLimit: Number(f('bookingLimit')),
            features: data.getAll('features'),
            active: data.has('active'),
          });
        if (op === 'enroll')
          Object.assign(p, {
            tenantId: f('tenantId'),
            plan: f('plan'),
            cycle: f('cycle'),
            trialDays: Number(f('trialDays')),
          });
        if (op === 'issue' || op === 'request_change')
          Object.assign(p, { plan: f('plan'), cycle: f('cycle') });
        if (op === 'settle')
          Object.assign(p, {
            method: f('method'),
            reference: f('reference'),
            confirmed: data.has('confirmed'),
          });
        if (op === 'suspend' || op === 'reactivate') p.reason = f('reason');
        if (!window.confirm(label + '?')) return;
        const serialized = JSON.stringify(p);
        const key = retry.current?.payload === serialized ? retry.current.key : crypto.randomUUID();
        retry.current = { key, payload: serialized };
        start(async () => {
          try {
            const result =
              op === 'request_change'
                ? await requestPlanChange(p)
                : await billingCommand({ key, payload: p });
            setMessage(result.message);
            if (result.ok) {
              retry.current = null;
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
