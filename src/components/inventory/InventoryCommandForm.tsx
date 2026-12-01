'use client';
import { useRef, useState, useTransition, type ReactNode } from 'react';
import { inventoryCommand } from '@/modules/inventory/actions';
import { rupeesToPaisa } from '@/modules/payments/schema';

type Operation = 'item' | 'supplier' | 'order' | 'submit' | 'cancel' | 'receive' | 'adjust';
export function InventoryCommandForm({
  tenant,
  branchId,
  op,
  children,
  label,
  itemId,
  orderId,
}: {
  tenant: string;
  branchId: string;
  op: Operation;
  children?: ReactNode;
  label: string;
  itemId?: string;
  orderId?: string;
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
        let payload: Record<string, string | number> = { op };
        switch (op) {
          case 'item':
            payload = {
              op,
              sku: field('sku'),
              name: field('name'),
              unit: field('unit'),
              reorder: Number(field('reorder')),
            };
            break;
          case 'supplier':
            payload = { op, name: field('name'), contact: field('contact') };
            break;
          case 'order':
            payload = {
              op,
              itemId: field('itemId'),
              supplierId: field('supplierId'),
              qty: Number(field('qty')),
              costPaisa: rupeesToPaisa(field('cost')),
            };
            break;
          case 'adjust':
            payload = {
              op,
              itemId: itemId ?? '',
              delta: Number(field('delta')),
              kind: field('kind'),
              reason: field('reason'),
            };
            break;
          case 'receive':
            payload = { op, orderId: orderId ?? '', qty: Number(field('qty')) };
            break;
          default:
            payload = { op, orderId: orderId ?? '' };
        }
        if (['adjust', 'receive', 'cancel', 'submit'].includes(op) && !window.confirm(label + '?')) return;
        const serialized = JSON.stringify(payload);
        const key = retry.current?.payload === serialized ? retry.current.key : crypto.randomUUID();
        retry.current = { key, payload: serialized };
        start(async () => {
          try {
            const result = await inventoryCommand({ tenant, branchId, key, payload });
            setMessage(result.ok ? 'Saved.' : (result.error ?? 'Unable to save.'));
            if (result.ok) {
              retry.current = null;
              if (op === 'submit' || op === 'cancel') setDone(true);
              else form.reset();
            }
          } catch {
            setMessage('Request interrupted. Retry the same values to check the result.');
          }
        });
      }}
    >
      <fieldset disabled={pending || done}>
        {children}
        <button type="submit" className="btn primary">
          {pending ? 'Saving…' : label}
        </button>
      </fieldset>
      <p role="status">{message}</p>
    </form>
  );
}
