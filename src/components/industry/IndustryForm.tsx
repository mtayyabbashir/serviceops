'use client';
import { useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { changeIndustry } from '@/modules/industry/actions';

type Pack = {
  code: string;
  name: string;
  customer_label: string;
  provider_label: string;
  visit_label: string;
};
export function PackFields({
  packs,
  initial,
}: {
  packs: Pack[];
  initial?: {
    pack_code: string;
    enabled: boolean;
    customer_label: string;
    provider_label: string;
    visit_label: string;
  };
}) {
  const [code, setCode] = useState(initial?.pack_code ?? packs[0]?.code ?? '');
  const selected = packs.find((p) => p.code === code);
  const [labels, setLabels] = useState({
    customer: initial?.customer_label ?? selected?.customer_label ?? '',
    provider: initial?.provider_label ?? selected?.provider_label ?? '',
    visit: initial?.visit_label ?? selected?.visit_label ?? '',
  });
  return (
    <>
      <label>
        Industry pack
        <select
          aria-label="Industry pack"
          name="pack"
          className="input"
          value={code}
          onChange={(e) => {
            const p = packs.find((x) => x.code === e.target.value);
            setCode(e.target.value);
            if (p)
              setLabels({ customer: p.customer_label, provider: p.provider_label, visit: p.visit_label });
          }}
        >
          {packs.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Customer terminology
        <input
          name="customerLabel"
          className="input"
          required
          maxLength={40}
          value={labels.customer}
          onChange={(e) => setLabels({ ...labels, customer: e.target.value })}
        />
      </label>
      <label>
        Provider terminology
        <input
          name="providerLabel"
          className="input"
          required
          maxLength={40}
          value={labels.provider}
          onChange={(e) => setLabels({ ...labels, provider: e.target.value })}
        />
      </label>
      <label>
        Appointment terminology
        <input
          name="visitLabel"
          className="input"
          required
          maxLength={40}
          value={labels.visit}
          onChange={(e) => setLabels({ ...labels, visit: e.target.value })}
        />
      </label>
      <label>
        <input type="checkbox" name="enabled" defaultChecked={initial?.enabled ?? false} /> Enable industry
        rules for new bookings
      </label>
    </>
  );
}
export function IndustryForm({
  tenant,
  op,
  label,
  fixed = {},
  children,
}: {
  tenant: string;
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
        const data = new FormData(e.currentTarget);
        const f = (n: string) => String(data.get(n) ?? '');
        const p: Record<string, unknown> = { op, ...fixed };
        if (op === 'configure')
          Object.assign(p, {
            pack: f('pack'),
            enabled: data.has('enabled'),
            customerLabel: f('customerLabel'),
            providerLabel: f('providerLabel'),
            visitLabel: f('visitLabel'),
          });
        if (op === 'service_rule')
          Object.assign(p, {
            enabled: data.has('enabled'),
            noticeMinutes: Number(f('noticeMinutes')),
            onlineAllowed: data.has('onlineAllowed'),
            checks: data.getAll('checks'),
          });
        if (op !== 'check' && !window.confirm(label + '?')) return;
        const serialized = JSON.stringify(p);
        const key = retry.current?.payload === serialized ? retry.current.key : crypto.randomUUID();
        retry.current = { key, payload: serialized };
        start(async () => {
          try {
            const r = await changeIndustry({ tenant, key, payload: p });
            setMessage(r.message);
            if (r.ok) {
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
