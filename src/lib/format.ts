/** Formatting helpers. Money is stored as integer paisa (bigint in the DB); formatting happens only in the UI. */

const PAISA_PER_RUPEE = 100n;

/** Formats paisa as the prototype did ("Rs 12,500"); shows paisa only when non-zero ("Rs 12,500.50"). */
export function formatMoneyPaisa(paisa: bigint | number): string {
  const value = typeof paisa === 'bigint' ? paisa : BigInt(Math.trunc(paisa));
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const rupees = abs / PAISA_PER_RUPEE;
  const rest = abs % PAISA_PER_RUPEE;
  const whole = rupees.toLocaleString('en-PK');
  const fraction = rest === 0n ? '' : '.' + rest.toString().padStart(2, '0');
  return `${negative ? '-' : ''}Rs ${whole}${fraction}`;
}

/** Prototype `initials()`: first letters of the first two words, upper-cased. */
export function initials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || '?'
  );
}

/** Prototype `statusClass()`: maps a status to a badge colour class. */
const STATUS_CLASS: Record<string, 'green' | 'blue' | 'purple' | 'amber' | 'red' | 'slate'> = {
  confirmed: 'green',
  completed: 'green',
  active: 'green',
  paid: 'green',
  approved: 'green',
  open: 'blue',
  checked_in: 'blue',
  in_service: 'purple',
  pending: 'amber',
  scheduled: 'blue',
  draft: 'slate',
  no_show: 'red',
  cancelled: 'red',
  suspended: 'red',
  failed: 'red',
  expired: 'red',
  trial: 'amber',
  qualified: 'green',
  won: 'green',
  lost: 'red',
  unpaid: 'amber',
  partial: 'amber',
  simulated: 'blue',
  low_stock: 'amber',
  sent: 'green',
  closed: 'slate',
  in_progress: 'blue',
  accepted: 'green',
  revoked: 'red',
  deactivated: 'slate',
  invited: 'amber',
  delivered: 'green',
  bounced: 'red',
  delayed: 'amber',
  maintenance: 'amber',
  retired: 'slate',
  archived: 'slate',
  // audit outcomes (FEAT-009)
  success: 'green',
  denied: 'red',
  failure: 'amber',
};

export function statusClass(status: string): string {
  return STATUS_CLASS[status.toLowerCase()] ?? 'slate';
}

const LABEL_OVERRIDES: Record<string, string> = {
  vip: 'VIP',
  sms: 'SMS',
  jazzcash: 'JazzCash',
  easypaisa: 'Easypaisa',
  crm: 'CRM',
};

/**
 * Turns a stored code into a readable label for dropdowns and badges:
 * "appointment.status_changed" → "Appointment status changed", "no_show" → "No show", "vip" → "VIP".
 * The stored value is unchanged; only the visible text is.
 */
export function humanize(code: string): string {
  const words = code
    .trim()
    .split(/[._\s-]+/)
    .filter(Boolean)
    .map((w) => LABEL_OVERRIDES[w.toLowerCase()] ?? w.toLowerCase());
  if (!words.length) return code;
  const first = words[0]!;
  words[0] = first === first.toLowerCase() ? first.charAt(0).toUpperCase() + first.slice(1) : first;
  return words.join(' ');
}
