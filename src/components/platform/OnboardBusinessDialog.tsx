'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Field } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Button } from '@/components/ui/primitives';
import { onboardBusiness } from '@/modules/platform/onboarding-actions';

interface FormState {
  name: string;
  slug: string;
  industry: string;
  plan: 'starter' | 'growth' | 'enterprise';
  branchName: string;
  branchCity: string;
  branchAddress: string;
  ownerEmail: string;
  ownerFirst: string;
  ownerLast: string;
}
const EMPTY: FormState = {
  name: '',
  slug: '',
  industry: 'Dental Clinic',
  plan: 'starter',
  branchName: 'Main Branch',
  branchCity: 'Lahore',
  branchAddress: '',
  ownerEmail: '',
  ownerFirst: '',
  ownerLast: '',
};
const INDUSTRIES = [
  ['Dental Clinic', 'Dental clinic'],
  ['Medical Clinic', 'Medical clinic'],
  ['Physiotherapy', 'Physiotherapy'],
  ['Aesthetic Clinic', 'Aesthetic clinic'],
  ['Salon & Spa', 'Salon & spa'],
  ['Sports Facility', 'Sports venue / court'],
  ['Education', 'Education & tuition'],
  ['Automotive', 'Automotive services'],
  ['Pet Care', 'Pet care'],
  ['Home Services', 'Home services'],
] as const;

export function OnboardBusinessDialog() {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [slugEdited, setSlugEdited] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState('');
  const [created, setCreated] = useState<{ slug: string; url: string } | null>(null);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));
  function close() {
    if (pending) return;
    setOpen(false);
    setError('');
    setCreated(null);
    setForm(EMPTY);
    setSlugEdited(false);
  }
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    setError('');
    startTransition(async () => {
      const result = await onboardBusiness(form);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setCreated({ slug: result.slug, url: result.invitationUrl });
      toast('Business and first branch created');
      router.refresh();
    });
  }
  const slugFromName = (name: string) =>
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 49);
  return (
    <>
      <Button icon="plus" onClick={() => setOpen(true)}>
        New business
      </Button>
      <Modal
        open={open}
        title={created ? 'Business created' : 'Onboard a business'}
        subtitle={
          created
            ? 'Share the owner invitation securely to activate their Business Admin account.'
            : 'Create a tenant, first branch and owner invitation in one transaction.'
        }
        size="wide"
        onClose={close}
      >
        {created ? (
          <div className="card-content">
            <div className="info-box" role="status">
              <strong>{created.slug}</strong> has been created with a trial subscription. The owner has 7 days
              to accept the invitation, create a password and join their workspace.
            </div>
            <div className="field" style={{ marginTop: 16 }}>
              <label htmlFor="new-owner-invitation-link">One-time owner invitation link</label>
              <input
                id="new-owner-invitation-link"
                className="input"
                readOnly
                value={created.url}
                onFocus={(e) => e.currentTarget.select()}
              />
              <small className="subtle">
                Treat this link as a password. Share privately with the intended owner. It is not saved in the
                browser.
              </small>
            </div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 18 }}>
              <Button variant="" onClick={close}>
                Close
              </Button>
              <Button
                icon="check"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(created.url);
                    toast('Invitation link copied');
                  } catch {
                    toast('Select the link above and copy it manually', true);
                  }
                }}
              >
                Copy invitation link
              </Button>
            </div>
          </div>
        ) : (
          <form noValidate onSubmit={submit} id="business-onboarding-form">
            {error ? (
              <div className="warning-box" role="alert" style={{ marginBottom: 16 }}>
                {error}
              </div>
            ) : null}
            <h3>Business details</h3>
            <div className="form-grid" style={{ marginTop: 12 }}>
              <Field
                name="businessName"
                label="Business name"
                required
                maxLength={120}
                value={form.name}
                onChange={(e) => {
                  const name = e.target.value;
                  setForm((v) => ({ ...v, name, slug: slugEdited ? v.slug : slugFromName(name) }));
                }}
              />
              <Field
                name="slug"
                label="Workspace URL identifier"
                required
                maxLength={49}
                value={form.slug}
                hint="Lowercase letters, numbers and hyphens only"
                onChange={(e) => {
                  setSlugEdited(true);
                  set('slug', e.target.value.toLowerCase());
                }}
              />
              <Field
                name="industry"
                label="Industry"
                type="select"
                required
                options={INDUSTRIES}
                value={form.industry}
                onChange={(e) => set('industry', e.target.value)}
              />
              <Field
                name="plan"
                label="Subscription"
                type="select"
                required
                options={[
                  ['starter', 'Starter'],
                  ['growth', 'Growth'],
                  ['enterprise', 'Enterprise'],
                ]}
                value={form.plan}
                onChange={(e) => set('plan', e.target.value as FormState['plan'])}
              />
            </div>
            <h3 style={{ marginTop: 20 }}>First branch</h3>
            <div className="form-grid" style={{ marginTop: 12 }}>
              <Field
                name="branchName"
                label="Branch name"
                required
                maxLength={120}
                value={form.branchName}
                onChange={(e) => set('branchName', e.target.value)}
              />
              <Field
                name="branchCity"
                label="City"
                required
                maxLength={80}
                value={form.branchCity}
                onChange={(e) => set('branchCity', e.target.value)}
              />
              <Field
                name="branchAddress"
                label="Address (optional)"
                className="full"
                maxLength={300}
                value={form.branchAddress}
                onChange={(e) => set('branchAddress', e.target.value)}
              />
            </div>
            <h3 style={{ marginTop: 20 }}>Business administrator</h3>
            <div className="form-grid" style={{ marginTop: 12 }}>
              <Field
                name="ownerFirst"
                label="First name"
                required
                maxLength={80}
                value={form.ownerFirst}
                onChange={(e) => set('ownerFirst', e.target.value)}
              />
              <Field
                name="ownerLast"
                label="Last name"
                required
                maxLength={80}
                value={form.ownerLast}
                onChange={(e) => set('ownerLast', e.target.value)}
              />
              <Field
                name="ownerEmail"
                label="Owner email"
                type="email"
                className="full"
                required
                maxLength={254}
                value={form.ownerEmail}
                onChange={(e) => set('ownerEmail', e.target.value)}
              />
            </div>
            <div className="info-box" style={{ marginTop: 16 }}>
              The owner will be invited as Business Admin, with full business access. Other employees can be
              invited by that owner through Team & Permissions.
            </div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 18 }}>
              <Button variant="" onClick={close} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? 'Creating business…' : 'Create & invite owner'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
