'use client';
import { useState, useTransition } from 'react';
import { closeCashDay } from '@/modules/payments/reconciliation';
import { pkr, cashVariance } from '@/modules/payments/finance';
import { rupeesToPaisa } from '@/modules/payments/schema';

export function CashCloseForm({
  tenant,
  branchId,
  day,
  received,
  refunded,
}: {
  tenant: string;
  branchId: string;
  day: string;
  received: number;
  refunded: number;
}) {
  const [opening, setOpening] = useState('0');
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  const variance = cashVariance(rupeesToPaisa(opening), received, refunded, rupeesToPaisa(counted));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!window.confirm('Save this permanent daily cash count?')) return;
        start(async () => {
          const r = await closeCashDay({ tenant, branchId, day, opening, counted, note });
          setMessage(r.ok ? 'Cash reconciliation saved.' : (r.error ?? 'Unable to save.'));
          if (r.ok) setDone(true);
        });
      }}
    >
      <fieldset disabled={pending || done}>
        <div className="form-grid">
          <label>
            Opening cash (PKR)
            <input
              className="input"
              type="number"
              min="0"
              step="0.01"
              required
              value={opening}
              onChange={(e) => setOpening(e.target.value)}
            />
          </label>
          <label>
            Actual counted cash (PKR)
            <input
              className="input"
              type="number"
              min="0"
              step="0.01"
              required
              value={counted}
              onChange={(e) => setCounted(e.target.value)}
            />
          </label>
          <label className="full">
            Variance reason / notes
            <input
              className="input"
              maxLength={250}
              required={variance !== 0}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        </div>
        <p>
          Cash received: {pkr(received)} · Cash refunded: {pkr(refunded)}
        </p>
        <p>
          Expected cash: {pkr(rupeesToPaisa(opening) + received - refunded)} · Variance:{' '}
          {counted ? pkr(variance) : '—'}
        </p>
        <button className="btn primary" type="submit">
          {pending ? 'Saving…' : 'Close cash day'}
        </button>
      </fieldset>
      <p role="status">{message}</p>
    </form>
  );
}
