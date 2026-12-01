'use client';

import { useRef, useState, useTransition } from 'react';
import { whatsappCommand } from '@/modules/whatsapp/actions';
import type { Database } from '@/lib/supabase/database.types';

type Settings = Database['public']['Tables']['whatsapp_settings']['Row'];
type Customer = { id: string; full_name: string; phone_e164: string | null };

export function WhatsAppForm({
  tenant,
  settings,
  customers,
}: {
  tenant: string;
  settings?: Settings;
  customers?: Customer[];
}) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState('');
  const retry = useRef<{ key: string; serialized: string } | null>(null);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const payload = customers
          ? {
              op: 'consent',
              customerId: String(data.get('customerId') ?? ''),
              optedIn: data.get('choice') === 'grant',
              source: data.get('choice') === 'grant' ? String(data.get('source')) : 'withdrawal',
              confirmed: data.has('confirmed'),
            }
          : {
              op: 'settings',
              version: settings?.version ?? 1,
              enabled: data.has('enabled'),
              confirmations: data.has('confirmations'),
              reminders: data.has('reminders'),
              reminderHours: Number(data.get('reminderHours')),
            };
        if (
          !window.confirm(
            customers ? 'Record this customer consent decision?' : 'Save notification settings?',
          )
        )
          return;
        const serialized = JSON.stringify(payload);
        const key = retry.current?.serialized === serialized ? retry.current.key : crypto.randomUUID();
        retry.current = { key, serialized };
        start(async () => {
          try {
            const result = await whatsappCommand({ tenant, key, payload });
            setMessage(result.ok ? 'Saved.' : (result.error ?? 'Unable to save.'));
            if (result.ok) {
              retry.current = null;
              if (customers) form.reset();
            }
          } catch {
            setMessage('Request interrupted. Retry with the same values.');
          }
        });
      }}
    >
      <fieldset disabled={pending}>
        {customers ? (
          <div className="form-grid">
            <label>
              Customer
              <select className="input" name="customerId" required>
                <option value="">Select customer</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name} — {c.phone_e164}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Consent decision
              <select className="input" name="choice">
                <option value="withdraw">Withdraw consent</option>
                <option value="grant">Record explicit opt-in</option>
              </select>
            </label>
            <label>
              Opt-in source
              <select className="input" name="source">
                <option value="written">Written</option>
                <option value="verbal">Verbal</option>
                <option value="online">Online</option>
              </select>
            </label>
            <label>
              <input type="checkbox" name="confirmed" /> Customer explicitly agreed to appointment
              notifications on WhatsApp (required for opt-in).
            </label>
          </div>
        ) : (
          <div className="form-grid">
            <label>
              <input type="checkbox" name="enabled" defaultChecked={settings?.enabled ?? false} /> Enable
              appointment notifications
            </label>
            <label>
              <input type="checkbox" name="confirmations" defaultChecked={settings?.confirmations ?? true} />{' '}
              Send confirmations
            </label>
            <label>
              <input type="checkbox" name="reminders" defaultChecked={settings?.reminders ?? true} /> Send
              reminders
            </label>
            <label>
              Reminder lead time (hours)
              <input
                name="reminderHours"
                className="input"
                type="number"
                min="1"
                max="168"
                required
                defaultValue={settings?.reminder_hours ?? 24}
              />
            </label>
          </div>
        )}
        <button type="submit" className="btn primary">
          {pending ? 'Saving…' : customers ? 'Save consent' : 'Save settings'}
        </button>
      </fieldset>
      <p role="status">{message}</p>
    </form>
  );
}
