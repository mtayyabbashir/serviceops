import { describe, expect, it } from 'vitest';
import { scheduleInput } from '@/modules/analytics/schedule';
import { renderTemplate } from '@/modules/email/templates';

const id = '11111111-1111-4111-8111-111111111111';
const base = {
  tenant: 'elmwood-dental',
  key: id,
  payload: {
    op: 'create',
    branchId: '',
    frequency: 'daily',
    localTime: '09:30',
    timeZone: 'Asia/Karachi',
  },
};

describe('report scheduling', () => {
  it('requires the appropriate recurrence fields', () => {
    expect(scheduleInput.safeParse(base).success).toBe(true);
    expect(
      scheduleInput.safeParse({ ...base, payload: { ...base.payload, frequency: 'weekly' } }).success,
    ).toBe(false);
    expect(
      scheduleInput.safeParse({ ...base, payload: { ...base.payload, frequency: 'weekly', dayOfWeek: 2 } })
        .success,
    ).toBe(true);
    expect(
      scheduleInput.safeParse({ ...base, payload: { ...base.payload, localTime: '24:00' } }).success,
    ).toBe(false);
  });

  it('renders a secure application link and rejects external destinations', () => {
    const ctx = { appUrl: 'https://serviceops.example' };
    const vars = {
      heading: 'Scheduled report',
      message: 'Sign in to view.',
      reportPath: '/app/elmwood-dental/analytics?from=2026-11-01&to=2026-11-30',
    };
    const rendered = renderTemplate('system_notice', 1, vars, ctx);
    expect(rendered.text).toContain(ctx.appUrl + vars.reportPath);
    expect(rendered.html).toContain('Open secure report');
    expect(() =>
      renderTemplate('system_notice', 1, { ...vars, reportPath: 'https://untrusted.example' }, ctx),
    ).toThrow();
  });
});
