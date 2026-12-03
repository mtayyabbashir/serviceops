'use client';
import { useState, useTransition } from 'react';
import { refundPayment } from '@/modules/payments/refunds';

export function RefundControl({
  tenant,
  paymentId,
  remaining,
}: {
  tenant: string;
  paymentId: string;
  remaining: number;
}) {
  const [amount, setAmount] = useState((remaining / 100).toFixed(2));
  const [reason, setReason] = useState('');
  const [key, setKey] = useState('');
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const [done, setDone] = useState(false);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const paisa = Math.round(Number(amount) * 100);
        if (!Number.isSafeInteger(paisa) || paisa <= 0 || paisa > remaining) return;
        if (!window.confirm('Confirm that this manual refund has been authorized and returned?')) return;
        const requestKey = key || crypto.randomUUID();
        setKey(requestKey);
        start(async () => {
          const result = await refundPayment({
            tenant,
            paymentId,
            amountPaisa: paisa,
            reason,
            key: requestKey,
          });
          setMessage(result.ok ? 'Refund recorded.' : (result.error ?? 'Refund failed.'));
          if (result.ok) setDone(true);
        });
      }}
    >
      <label>
        Refund amount (PKR)
        <input
          className="input"
          type="number"
          min="0.01"
          max={remaining / 100}
          step="0.01"
          required
          value={amount}
          onChange={(e) => {
            setAmount(e.target.value);
            setKey('');
          }}
          disabled={pending || done}
        />
      </label>
      <label>
        Reason
        <input
          className="input"
          required
          minLength={3}
          maxLength={250}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            setKey('');
          }}
          disabled={pending || done}
        />
      </label>
      <button className="btn danger" type="submit" disabled={pending || done || remaining <= 0}>
        {pending ? 'Recording…' : 'Record refund'}
      </button>
      <p role="status">{message}</p>
    </form>
  );
}
