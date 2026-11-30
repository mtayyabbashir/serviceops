'use client';

import { useState, useTransition } from 'react';
import { changeMemberStatus } from '@/modules/team/lifecycle-actions';
import { allowedMembershipTransitions } from '@/modules/team/lifecycle-schema';

export function MemberStatusControl({
  tenant,
  membershipId,
  version,
  status,
  canManage,
  canSuspend,
}: {
  tenant: string;
  membershipId: string;
  version: number;
  status: string;
  canManage: boolean;
  canSuspend: boolean;
}) {
  const options = allowedMembershipTransitions(status).filter((v) =>
    v === 'suspended' ? canSuspend : canManage,
  );
  const [selected, setSelected] = useState('');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [pending, startTransition] = useTransition();
  if (!options.length) return null;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!selected || reason.trim().length < 3) return;
        setMessage('');
        startTransition(async () => {
          const result = await changeMemberStatus({
            tenant,
            membershipId,
            expectedVersion: version,
            status: selected,
            reason,
          });
          setMessage(result.ok ? 'Membership updated.' : (result.error ?? 'Unable to update membership.'));
          if (result.ok) {
            setSelected('');
            setReason('');
          }
        });
      }}
    >
      <label className="sr-only" htmlFor={`status-${membershipId}`}>
        Membership action
      </label>
      <select
        id={`status-${membershipId}`}
        value={selected}
        disabled={pending}
        required
        onChange={(event) => setSelected(event.target.value)}
      >
        <option value="">Change status</option>
        {options.map((v) => (
          <option key={v} value={v}>
            {v === 'active' ? 'Reactivate' : v === 'suspended' ? 'Suspend' : 'Deactivate'}
          </option>
        ))}
      </select>
      {selected ? (
        <>
          <label htmlFor={`reason-${membershipId}`}>Reason</label>
          <input
            id={`reason-${membershipId}`}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            minLength={3}
            maxLength={250}
            required
            disabled={pending}
          />
          <button className="btn sm" type="submit" disabled={pending}>
            {pending ? 'Saving…' : 'Confirm change'}
          </button>
        </>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
    </form>
  );
}
