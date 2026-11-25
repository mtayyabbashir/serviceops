'use client';
import { useState, useTransition } from 'react';
import { Field } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/primitives';
import { provisionTenant } from '@/modules/platform/actions';
import {
  INDUSTRIES,
  PLANS,
  RESOURCE_TYPES,
  identitySchema,
  operationsSchema,
  starterSchema,
} from '@/modules/platform/onboarding';

const SUBTITLES = ['Organization identity', 'Operations setup', 'Starter service'] as const;

type Data = Record<
  | 'name'
  | 'industry'
  | 'owner'
  | 'email'
  | 'phone'
  | 'branch'
  | 'city'
  | 'address'
  | 'plan'
  | 'open'
  | 'close'
  | 'serviceName'
  | 'serviceDuration'
  | 'servicePrice'
  | 'resourceType',
  string
>;

/** Prototype `onboardWizard()` defaults. */
const INITIAL: Data = {
  name: '',
  industry: 'Dental Clinic',
  owner: '',
  email: '',
  phone: '',
  branch: 'Main Branch',
  city: 'Lahore',
  address: '',
  plan: 'growth',
  open: '09:00',
  close: '20:00',
  serviceName: 'Initial consultation',
  serviceDuration: '30',
  servicePrice: '3000',
  resourceType: 'Room',
};

const money = (pkr: number) => `Rs ${pkr.toLocaleString('en-PK')}`;

function starterOf(d: Data) {
  return d.serviceName.trim() === ''
    ? { createService: false as const, resourceType: d.resourceType }
    : {
        createService: true as const,
        serviceName: d.serviceName,
        serviceDuration: d.serviceDuration,
        servicePrice: d.servicePrice,
        resourceType: d.resourceType,
      };
}

function validate(step: number, d: Data): Record<string, string> {
  const result =
    step === 0
      ? identitySchema.safeParse(d)
      : step === 1
        ? operationsSchema.safeParse(d)
        : starterSchema.safeParse(starterOf(d));
  const errors: Record<string, string> = {};
  if (!result.success)
    for (const issue of result.error.issues) {
      const key = String(issue.path[0] ?? '');
      if (key && !(key in errors)) errors[key] = issue.message;
    }
  return errors;
}

/**
 * "Onboard a new business" (FEAT-008b): the prototype's 3-step wizard. Finishing calls `provision_tenant`,
 * which creates the business, its first branch, the optional starter service/resource and invites the
 * owner; the platform admin does not join the business (D8-5).
 */
export function OnboardWizard({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [step, setStep] = useState(0);
  const [data, setData] = useState<Data>(INITIAL);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // One id per wizard: a double submit or a retry after a lost response returns the first result (D8b-6).
  const [requestId] = useState(() => crypto.randomUUID());

  const set = (key: keyof Data) => (e: { target: { value: string } }) =>
    setData((d) => ({ ...d, [key]: e.target.value }));
  const fieldProps = (key: keyof Data) => ({
    name: key,
    value: data[key],
    onChange: set(key),
    error: errors[key],
  });

  function next() {
    if (pending) return;
    const found = validate(step, data);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setError(null);
    if (step < 2) {
      setStep(step + 1);
      return;
    }
    startTransition(async () => {
      const result = await provisionTenant({
        requestId,
        identity: {
          name: data.name,
          industry: data.industry,
          owner: data.owner,
          email: data.email,
          phone: data.phone,
        },
        operations: {
          branch: data.branch,
          city: data.city,
          address: data.address,
          plan: data.plan,
          open: data.open,
          close: data.close,
        },
        starter: starterOf(data),
      });
      if (!result.ok) {
        if (result.step !== undefined) setStep(result.step);
        setError(result.error ?? 'Couldn’t onboard the business.');
        return;
      }
      onDone(`${result.tenantName} onboarded. Invitation sent to ${result.ownerEmail}.`);
    });
  }

  const one = (
    <div className="form-grid">
      <Field
        label="Registered business name"
        required
        maxLength={120}
        autoComplete="organization"
        {...fieldProps('name')}
      />
      <Field label="Industry" type="select" required options={INDUSTRIES} {...fieldProps('industry')} />
      <Field
        label="Primary owner name"
        required
        maxLength={161}
        autoComplete="off"
        {...fieldProps('owner')}
      />
      <Field
        label="Owner email"
        type="email"
        required
        maxLength={254}
        autoComplete="off"
        {...fieldProps('email')}
      />
      <Field label="Contact phone" type="tel" maxLength={20} {...fieldProps('phone')} />
    </div>
  );
  const two = (
    <div className="form-grid">
      <Field label="First branch name" required maxLength={120} {...fieldProps('branch')} />
      <Field label="City" required maxLength={80} {...fieldProps('city')} />
      <Field label="Branch address" maxLength={300} {...fieldProps('address')} />
      <Field
        label="Subscription plan"
        type="select"
        required
        options={PLANS.map(([value, label, price]) => [value, `${label} · ${money(price)}/mo`] as const)}
        {...fieldProps('plan')}
      />
      <Field label="Opens at" type="time" required {...fieldProps('open')} />
      <Field label="Closes at" type="time" required {...fieldProps('close')} />
    </div>
  );
  const serviceRequired = data.serviceName.trim() !== '';
  const three = (
    <>
      <div className="form-grid">
        <Field
          label="First bookable service"
          maxLength={80}
          hint="Optional: leave empty to add services later."
          {...fieldProps('serviceName')}
        />
        <Field
          label="Service duration (minutes)"
          type="number"
          min={5}
          max={600}
          step={5}
          required={serviceRequired}
          disabled={!serviceRequired}
          {...fieldProps('serviceDuration')}
        />
        <Field
          label="Service price (PKR)"
          type="number"
          min={0}
          max={10000000}
          step="0.01"
          required={serviceRequired}
          disabled={!serviceRequired}
          {...fieldProps('servicePrice')}
        />
        <Field
          label="Requires resource"
          type="select"
          options={[...RESOURCE_TYPES.map((v) => [v, v] as const), ['', 'None'] as const]}
          {...fieldProps('resourceType')}
        />
      </div>
      <div className="section-gap" />
      <div className="info-box">
        On completion ServiceOps creates the business (in trial), its first branch
        {serviceRequired ? ', the starter service' : ''}
        {data.resourceType ? ` and a “${data.resourceType} 01” resource` : ''} in one step, and emails{' '}
        <strong>{data.email || 'the owner'}</strong> an invitation to become its Business Admin. You won’t
        join the business yourself.
      </div>
    </>
  );

  return (
    <Modal
      open
      title="Onboard a new business"
      subtitle="Platform administrator · tenant provisioning"
      onClose={() => !pending && onClose()}
      footer={
        <>
          {step > 0 ? (
            <Button
              variant=""
              icon="left"
              onClick={() => {
                setErrors({});
                setError(null);
                setStep(step - 1);
              }}
              disabled={pending}
            >
              Back
            </Button>
          ) : null}
          <Button variant="" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="onboard-form" icon={step === 2 ? 'check' : 'arrow'} disabled={pending}>
            {pending ? 'Creating…' : step === 2 ? 'Create business workspace' : 'Continue'}
          </Button>
        </>
      }
    >
      <div className="step-dots" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <span key={i} className={`step-dot ${i <= step ? 'active' : ''}`} />
        ))}
      </div>
      <div className="eyebrow" aria-live="polite">
        STEP {step + 1} OF 3 · {SUBTITLES[step]!.toUpperCase()}
      </div>
      <form
        id="onboard-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          next();
        }}
      >
        {error ? (
          <div className="warning-box" role="alert" style={{ marginBottom: 15 }}>
            {error}
          </div>
        ) : null}
        {[one, two, three][step]}
      </form>
    </Modal>
  );
}
