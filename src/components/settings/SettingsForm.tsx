'use client';
import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Field } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/Toast';
import { Badge, Button, Card, PageHead } from '@/components/ui/primitives';
import { saveBusinessSettings } from '@/modules/settings/actions';
import { SLOT_MINUTES, type TenantSettings } from '@/modules/settings/schema';

export interface SettingsFormProps {
  tenant: string;
  /** Toggles of modules switched off for this deployment (D-15); their stored values are kept. */
  hiddenToggles?: readonly string[];
  version: number;
  medical: boolean;
  identity: {
    name: string;
    logo: string;
    industry: string;
    plan: string;
    status: string;
    slug: string;
    timeZone: string;
    currency: string;
  };
  profile: { name: string; contactPhone: string; contactEmail: string; address: string };
  settings: TenantSettings;
}

type NumberKey =
  'cancel_hours' | 'lead_hours' | 'deposit_percent' | 'default_daily_capacity' | 'max_extra_patients';
type BooleanKey = 'allow_online' | 'send_reminders' | 'require_deposit' | 'notifications';

// Prototype setting rows, with the "simulated/future" captions replaced by what the setting really does.
const TOGGLES: readonly [BooleanKey, string, string][] = [
  ['allow_online', 'Allow customer self-service booking', 'Customers may book their own available slots'],
  ['send_reminders', 'Appointment reminders', 'Remind customers before their appointments'],
  [
    'require_deposit',
    'Require booking deposit',
    'Online bookings ask for the default deposit (recorded, not charged)',
  ],
  ['notifications', 'Operational notifications', 'Add updates to notification centre'],
];

function Toggle({
  name,
  title,
  caption,
  checked,
  onChange,
}: {
  name: string;
  title: string;
  caption: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="setting-row">
      <div>
        <strong id={`${id}-title`}>{title}</strong>
        <span id={`${id}-caption`}>{caption}</span>
      </div>
      <input
        type="checkbox"
        name={name}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-caption`}
        style={{ width: 17, height: 17, accentColor: '#12897c' }}
      />
    </div>
  );
}

/** Prototype `settingsPage()`, saved through the FEAT-010 database function. */
export function SettingsForm({
  tenant,
  version,
  medical,
  identity,
  profile,
  settings,
  hiddenToggles = [],
}: SettingsFormProps) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState(profile);
  const [times, setTimes] = useState({
    default_opens_at: settings.default_opens_at,
    default_closes_at: settings.default_closes_at,
  });
  const [slot, setSlot] = useState(String(settings.slot_minutes));
  const [numbers, setNumbers] = useState<Record<NumberKey, string>>({
    cancel_hours: String(settings.cancel_hours),
    lead_hours: String(settings.lead_hours),
    deposit_percent: String(settings.deposit_percent),
    default_daily_capacity: String(settings.default_daily_capacity),
    max_extra_patients: String(settings.max_extra_patients),
  });
  const [flags, setFlags] = useState({
    allow_online: settings.allow_online,
    send_reminders: settings.send_reminders,
    require_deposit: settings.require_deposit,
    notifications: settings.notifications,
    allow_extended_shifts: settings.allow_extended_shifts,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const num = (v: string) => (v.trim() === '' ? Number.NaN : Number(v));
  const fieldError = (key: string) => errors[key];

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    setErrors({});
    setFormError(null);
    startTransition(async () => {
      const result = await saveBusinessSettings({
        tenant,
        version,
        profile: form,
        settings: {
          ...times,
          slot_minutes: Number(slot),
          cancel_hours: num(numbers.cancel_hours),
          lead_hours: num(numbers.lead_hours),
          deposit_percent: num(numbers.deposit_percent),
          // Non-healthcare businesses keep their stored capacity values; extended shifts stay off.
          default_daily_capacity: num(numbers.default_daily_capacity),
          max_extra_patients: num(numbers.max_extra_patients),
          ...flags,
          allow_extended_shifts: medical && flags.allow_extended_shifts,
        },
      });
      if (!result.ok) {
        const fields = result.fieldErrors ?? {};
        setErrors(fields);
        setFormError(
          Object.keys(fields).length
            ? 'Check the highlighted fields.'
            : (result.error ?? 'Couldn’t save the settings.'),
        );
        toast(result.error ?? 'Couldn’t save the settings.', true);
        return;
      }
      toast('Business settings saved');
      router.refresh();
    });
  }

  const numberField = (key: NumberKey, label: string, min: number, max: number) => (
    <Field
      name={key}
      label={label}
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      step={1}
      value={numbers[key]}
      onChange={(e) => setNumbers({ ...numbers, [key]: e.target.value })}
      error={fieldError(`settings.${key}`)}
    />
  );

  return (
    <>
      <PageHead
        title="Business settings"
        subtitle="Configure business policies, medical extensions and customer booking preferences."
        actions={
          <Button icon="check" type="submit" form="settings-form" disabled={pending}>
            {pending ? 'Saving…' : 'Save settings'}
          </Button>
        }
      />
      <h2 className="sr-only">Settings</h2>
      <div className="grid main-side">
        <section className="card" aria-labelledby="settings-policies-title">
          <div className="card-head">
            <div>
              <h3 id="settings-policies-title">Organization & booking policies</h3>
              <p>Settings apply to every branch of this business</p>
            </div>
            <Badge status={identity.status} />
          </div>
          <div className="card-content">
            <form id="settings-form" onSubmit={submit} noValidate>
              {formError ? (
                <div className="alert-strip" role="alert">
                  <Icon name="alert" size={17} />
                  <span>{formError}</span>
                </div>
              ) : null}
              <div className="form-grid">
                <Field
                  name="name"
                  label="Business display name"
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  error={fieldError('profile.name')}
                />
                <Field
                  name="phone"
                  label="Business phone"
                  type="tel"
                  maxLength={20}
                  value={form.contactPhone}
                  onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
                  error={fieldError('profile.contactPhone')}
                />
                <Field
                  name="email"
                  label="Contact email"
                  type="email"
                  maxLength={254}
                  value={form.contactEmail}
                  onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
                  error={fieldError('profile.contactEmail')}
                />
                <Field
                  name="address"
                  label="Business address"
                  maxLength={300}
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  error={fieldError('profile.address')}
                />
                <Field
                  name="open"
                  label="Default opening time"
                  type="time"
                  required
                  value={times.default_opens_at}
                  onChange={(e) => setTimes({ ...times, default_opens_at: e.target.value })}
                  error={fieldError('settings.default_opens_at')}
                />
                <Field
                  name="close"
                  label="Default closing time"
                  type="time"
                  required
                  value={times.default_closes_at}
                  onChange={(e) => setTimes({ ...times, default_closes_at: e.target.value })}
                  error={fieldError('settings.default_closes_at')}
                />
                <Field
                  name="slot"
                  label="Slot interval (minutes)"
                  type="select"
                  options={SLOT_MINUTES.map((m) => [String(m), `${m} minutes`] as const)}
                  value={slot}
                  onChange={(e) => setSlot(e.target.value)}
                  error={fieldError('settings.slot_minutes')}
                />
                {numberField('cancel_hours', 'Cancellation notice (hours)', 0, 168)}
                {numberField('lead_hours', 'Booking lead time (hours)', 0, 168)}
                {numberField('deposit_percent', 'Default deposit (%)', 0, 100)}
              </div>
              <div className="modal-divider" />
              {TOGGLES.filter(([key]) => !hiddenToggles.includes(key)).map(([key, title, caption]) => (
                <Toggle
                  key={key}
                  name={key}
                  title={title}
                  caption={caption}
                  checked={flags[key]}
                  onChange={(value) => setFlags({ ...flags, [key]: value })}
                />
              ))}
              {medical ? (
                <>
                  <div className="modal-divider" />
                  <div className="booking-section-title">
                    <Icon name="shield" size={16} /> Medical appointment capacity
                  </div>
                  <p className="muted small">
                    Healthcare-only settings. Increasing capacity never bypasses time or room conflicts.
                  </p>
                  <div className="form-grid">
                    {numberField(
                      'default_daily_capacity',
                      'Default normal patients per provider/day',
                      1,
                      100,
                    )}
                    {numberField('max_extra_patients', 'Maximum additional patients per provider/day', 0, 30)}
                  </div>
                  <Toggle
                    name="allow_extended_shifts"
                    title="Enable medical extended shifts"
                    caption="Managers can publish longer shifts and allow additional booked patients, subject to capacity and availability validation."
                    checked={flags.allow_extended_shifts}
                    onChange={(value) => setFlags({ ...flags, allow_extended_shifts: value })}
                  />
                </>
              ) : null}
              <button className="btn primary" type="submit" style={{ marginTop: 19 }} disabled={pending}>
                <Icon name="check" size={15} /> Save all settings
              </button>
            </form>
          </div>
        </section>
        <Card title="Business identity" subtitle="Organization information">
          <div className="profile-cover" style={{ height: 100 }} />
          <div className="profile-box">
            <div className="profile-big" aria-hidden="true">
              {identity.logo}
            </div>
            <h3 style={{ margin: '13px 0 3px' }}>{identity.name}</h3>
            <p className="muted small">
              {identity.industry} · {identity.plan} plan
            </p>
            <div className="kpi-line">
              <span>Workspace ID</span>
              <strong>{identity.slug}</strong>
            </div>
            <div className="kpi-line">
              <span>Currency</span>
              <strong>{identity.currency}</strong>
            </div>
            <div className="kpi-line">
              <span>Timezone</span>
              <strong>{identity.timeZone}</strong>
            </div>
          </div>
          <div className="alert-strip">
            <Icon name="shield" size={17} />
            <span>
              Changes are checked on the server, apply to every branch and are recorded in the activity log.
              Time zone and currency are fixed for businesses in Pakistan.
            </span>
          </div>
        </Card>
      </div>
    </>
  );
}
