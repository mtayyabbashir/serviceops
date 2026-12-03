import { describe, expect, it } from 'vitest';
import { campaignInput } from '@/modules/campaigns/schema';
import { renderTemplate } from '@/modules/email/templates';

const id = '11111111-1111-4111-8111-111111111111';
const base = {
  tenant: 'elmwood-dental',
  key: id,
  payload: {
    op: 'schedule',
    campaignId: id,
    version: 1,
    templateVersion: 1,
    scheduledAt: '2026-12-03T10:00:00+05:00',
    expectedCount: 50,
    confirmed: true,
  },
};

describe('Campaign validation and marketing rendering', () => {
  it('requires confirmation, a template version and a bounded audience', () => {
    expect(campaignInput.safeParse(base).success).toBe(true);
    expect(campaignInput.safeParse({ ...base, payload: { ...base.payload, confirmed: false } }).success).toBe(
      false,
    );
    expect(
      campaignInput.safeParse({ ...base, payload: { ...base.payload, templateVersion: 0 } }).success,
    ).toBe(false);
    expect(
      campaignInput.safeParse({ ...base, payload: { ...base.payload, expectedCount: 501 } }).success,
    ).toBe(false);
  });
  it('escapes campaign content and includes the marketing disclosure and unsubscribe link', () => {
    const result = renderTemplate(
      'marketing_campaign',
      1,
      {
        heading: 'Offer',
        businessName: 'Example',
        message: '<script>alert(1)</script>',
        unsubscribeToken: id,
      },
      { appUrl: 'https://serviceops.example' },
    );
    expect(result.html).toContain('&lt;script&gt;');
    expect(result.html).not.toContain('<script>');
    expect(result.text).toContain('Marketing message');
    expect(result.text).toContain('https://serviceops.example/api/campaigns/unsubscribe?token=' + id);
  });
  it('rejects a malformed unsubscribe token', () => {
    expect(() =>
      renderTemplate(
        'marketing_campaign',
        1,
        { heading: 'Offer', businessName: 'Example', message: 'Test', unsubscribeToken: 'bad' },
        { appUrl: 'https://serviceops.example' },
      ),
    ).toThrow();
  });
});
