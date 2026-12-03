'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { cancelCheckout, submitCheckout } from '@/modules/portal/checkout-actions';

type Target = { kind: 'invoice' | 'package'; targetId: string; version: number; amountPaisa: number };
export function CheckoutForm({
  slug,
  target,
  branches,
}: {
  slug: string;
  target: Target;
  branches: { id: string; name: string }[];
}) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState('');
  const retry = useRef<{ payload: string; key: string } | null>(null);
  const router = useRouter();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const payload = {
          ...target,
          branchId: String(data.get('branchId')),
          method: String(data.get('method')),
          reference: String(data.get('reference')),
        };
        if (!window.confirm('Submit this receipt for staff verification?')) return;
        const serialized = JSON.stringify(payload);
        const key = retry.current?.payload === serialized ? retry.current.key : crypto.randomUUID();
        retry.current = { payload: serialized, key };
        start(async () => {
          try {
            const result = await submitCheckout(slug, key, payload);
            setMessage(result.message);
            if (result.ok) {
              retry.current = null;
              router.refresh();
            }
          } catch {
            setMessage('Request interrupted. Retry with the same details.');
          }
        });
      }}
    >
      <fieldset disabled={pending} className="form-grid">
        <label>
          Branch
          <select name="branchId" className="input" required>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Payment method
          <select name="method" className="input">
            <option value="bank_transfer">Bank transfer</option>
            <option value="jazzcash">JazzCash</option>
            <option value="easypaisa">Easypaisa</option>
            <option value="card">Card (paid separately)</option>
            <option value="cash">Cash (paid separately)</option>
            <option value="other">Other</option>
          </select>
        </label>
        <label>
          Receipt / transaction reference
          <input name="reference" className="input" minLength={3} maxLength={120} required />
        </label>
        <button className="btn primary" type="submit">
          {pending ? 'Submitting…' : 'Submit for verification'}
        </button>
      </fieldset>
      <p role="status">{message}</p>
    </form>
  );
}
export function CancelCheckout({ slug, id }: { slug: string; id: string }) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState('');
  const router = useRouter();
  return (
    <>
      <button
        className="btn"
        disabled={pending}
        type="button"
        onClick={() => {
          if (!window.confirm('Cancel this pending request?')) return;
          start(async () => {
            try {
              const r = await cancelCheckout(slug, id);
              setMessage(r.message);
              if (r.ok) router.refresh();
            } catch {
              setMessage('Try again.');
            }
          });
        }}
      >
        Cancel request
      </button>
      <p role="status">{message}</p>
    </>
  );
}
