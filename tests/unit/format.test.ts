import { describe, expect, it } from 'vitest';
import { formatMoneyPaisa, humanize, initials, statusClass } from '@/lib/format';

describe('formatMoneyPaisa (money stored as integer paisa, BR-PY-07)', () => {
  it('formats whole rupees like the prototype', () => {
    expect(formatMoneyPaisa(10350000n)).toBe('Rs 103,500');
    expect(formatMoneyPaisa(0n)).toBe('Rs 0');
  });
  it('shows paisa only when non-zero, padded to two digits', () => {
    expect(formatMoneyPaisa(1250050n)).toBe('Rs 12,500.50');
    expect(formatMoneyPaisa(105n)).toBe('Rs 1.05');
  });
  it('handles negatives (refund displays) and numbers', () => {
    expect(formatMoneyPaisa(-250000n)).toBe('-Rs 2,500');
    expect(formatMoneyPaisa(4900)).toBe('Rs 49');
  });
  it('is exact for large values beyond float precision', () => {
    expect(formatMoneyPaisa(900719925474099312n)).toBe('Rs 9,007,199,254,740,993.12');
  });
});

describe('initials', () => {
  it('uses the first letters of the first two words', () => {
    expect(initials('Hassan Malik')).toBe('HM');
    expect(initials('  dr. zara  haider ')).toBe('DZ');
    expect(initials('Amna')).toBe('A');
    expect(initials('')).toBe('?');
  });
});

describe('statusClass', () => {
  it('maps prototype statuses to badge colours, case-insensitively, defaulting to slate', () => {
    expect(statusClass('confirmed')).toBe('green');
    expect(statusClass('IN_SERVICE')).toBe('purple');
    expect(statusClass('no_show')).toBe('red');
    expect(statusClass('pending')).toBe('amber');
    expect(statusClass('whatever')).toBe('slate');
  });
});

describe('humanize', () => {
  it('turns stored codes into readable labels', () => {
    expect(humanize('appointment.status_changed')).toBe('Appointment status changed');
    expect(humanize('no_show')).toBe('No show');
    expect(humanize('vip')).toBe('VIP');
    expect(humanize('payment.recorded')).toBe('Payment recorded');
    expect(humanize('jazzcash')).toBe('JazzCash');
    expect(humanize('gross collections')).toBe('Gross collections');
    expect(humanize('')).toBe('');
  });
});
