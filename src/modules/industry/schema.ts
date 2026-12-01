import { z } from 'zod';

export const packCodes = [
  'dental',
  'medical',
  'physio',
  'aesthetic',
  'salon',
  'fitness',
  'sports',
  'diagnostic',
] as const;
export const checkLabels = {
  room_ready: 'Room or station ready',
  equipment_ready: 'Equipment ready',
  administrative_consent_confirmed: 'Required administrative consent confirmed',
  service_preference_confirmed: 'Service preference confirmed',
  attendance_confirmed: 'Attendance confirmed',
  facility_rules_acknowledged: 'Facility rules acknowledged',
  preparation_instructions_acknowledged: 'Preparation instructions acknowledged',
} as const;
export const checkCodes = Object.keys(checkLabels) as [
  keyof typeof checkLabels,
  ...(keyof typeof checkLabels)[],
];
const label = z.string().trim().min(1).max(40);
const id = z.uuid();
export const industryInput = z.object({
  tenant: z.string().regex(/^[a-z0-9-]{2,63}$/),
  key: id,
  payload: z.discriminatedUnion('op', [
    z.object({
      op: z.literal('configure'),
      pack: z.enum(packCodes),
      enabled: z.boolean(),
      customerLabel: label,
      providerLabel: label,
      visitLabel: label,
      version: z.number().int().nonnegative(),
    }),
    z.object({
      op: z.literal('service_rule'),
      serviceId: id,
      enabled: z.boolean(),
      noticeMinutes: z.number().int().min(0).max(10080),
      onlineAllowed: z.boolean(),
      checks: z.array(z.enum(checkCodes)).max(7),
      version: z.number().int().nonnegative(),
    }),
    z.object({
      op: z.literal('check'),
      appointmentId: id,
      checkCode: z.enum(checkCodes),
      done: z.boolean(),
      version: z.number().int().positive(),
    }),
  ]),
});
export function checkLabel(code: string) {
  return checkLabels[code as keyof typeof checkLabels] ?? code.replaceAll('_', ' ');
}
