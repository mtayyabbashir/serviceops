import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { validSignature, templatePayload, type Config } from '@/modules/whatsapp/provider';
import { whatsappInput } from '@/modules/whatsapp/schema';

const id = '11111111-1111-4111-8111-111111111111';
const config: Config = {
  WHATSAPP_TENANT_ID: id,
  WHATSAPP_PHONE_NUMBER_ID: '123456789',
  WHATSAPP_ACCESS_TOKEN: 'synthetic-test-value',
  WHATSAPP_APP_SECRET: 'synthetic-test-secret',
  WHATSAPP_VERIFY_TOKEN: 'synthetic-test-verify-token',
  WHATSAPP_GRAPH_VERSION: 'v27.0',
  WHATSAPP_CONFIRMATION_TEMPLATE: 'appointment_confirmation',
  WHATSAPP_REMINDER_TEMPLATE: 'appointment_reminder',
  WHATSAPP_TEMPLATE_LANGUAGE: 'en_US',
};

describe('WhatsApp Business', () => {
  it('accepts signed bytes and rejects a modified body', () => {
    const body = '{"entry":[]}';
    const sig = 'sha256=' + createHmac('sha256', config.WHATSAPP_APP_SECRET).update(body).digest('hex');
    expect(validSignature(body, sig, config.WHATSAPP_APP_SECRET)).toBe(true);
    expect(validSignature(body + ' ', sig, config.WHATSAPP_APP_SECRET)).toBe(false);
  });
  it('uses a template and no clinical or customer name details', () => {
    const payload = templatePayload(config, {
      id,
      kind: 'reminder',
      phone: '+923001234567',
      appointment_start: '2026-12-01T09:00:00Z',
    });
    expect(payload.to).toBe('923001234567');
    expect(payload.template.name).toBe('appointment_reminder');
    expect(payload.biz_opaque_callback_data).toBe(id);
    expect(payload.template.components[0]?.parameters[0]?.text).toContain('PKT');
  });
  it('rejects invalid reminder windows', () => {
    expect(
      whatsappInput.safeParse({
        tenant: 'elmwood-dental',
        key: id,
        payload: {
          op: 'settings',
          enabled: true,
          confirmations: true,
          reminders: true,
          reminderHours: 169,
          version: 1,
        },
      }).success,
    ).toBe(false);
  });
});
