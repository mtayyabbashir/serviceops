'use client';
import { useFormStatus } from 'react-dom';

export function ConfirmRecoveryButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn primary" disabled={pending} aria-busy={pending}>
      {pending ? 'Verifying…' : 'Continue'}
    </button>
  );
}
