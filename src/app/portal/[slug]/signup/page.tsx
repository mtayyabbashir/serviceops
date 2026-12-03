import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { registerEmail, verifyRegistration } from '@/modules/portal/actions';
import { PortalForm } from '@/components/portal/PortalForm';
import { Card, PageHead } from '@/components/ui/primitives';

export default async function SignupPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const db = await createSupabaseServerClient();
  const { data } = await db.rpc('portal_business', { p_slug: slug });
  if (!data?.length) notFound();
  return (
    <>
      <PageHead title="Create customer account" subtitle={data[0]!.name} />
      <Card title="1. Request verification code">
        <PortalForm action={registerEmail.bind(null, slug)} label="Send verification code">
          <label>
            Email
            <input className="input" name="email" type="email" autoComplete="email" required />
          </label>
        </PortalForm>
      </Card>
      <div className="section-gap" />
      <Card title="2. Verify email and choose password">
        <PortalForm action={verifyRegistration.bind(null, slug)} label="Verify and register">
          <label>
            Email
            <input className="input" name="email" type="email" required />
          </label>
          <label>
            Verification code
            <input
              className="input"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              pattern="[0-9]{6,10}"
            />
          </label>
          <label>
            Password (12 characters minimum)
            <input
              className="input"
              name="password"
              type="password"
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
              required
            />
          </label>
        </PortalForm>
        <p>
          <a href={'/portal/' + slug + '/login'}>Already registered? Sign in</a>
        </p>
      </Card>
    </>
  );
}
