import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { requestPortalReset, confirmPortalReset } from '@/modules/portal/actions';
import { PortalForm } from '@/components/portal/PortalForm';
import { Card, PageHead } from '@/components/ui/primitives';

export default async function PortalRecoveryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const db = await createSupabaseServerClient();
  const { data } = await db.rpc('portal_business', { p_slug: slug });
  if (!data?.length) notFound();
  return (
    <>
      <PageHead title="Reset customer password" subtitle={data[0]!.name} />
      <Card title="Request recovery code">
        <PortalForm action={requestPortalReset.bind(null, slug)} label="Send recovery code">
          <label>
            Email
            <input name="email" className="input" type="email" autoComplete="email" required />
          </label>
        </PortalForm>
      </Card>
      <div className="section-gap" />
      <Card title="Verify code and set new password">
        <PortalForm action={confirmPortalReset.bind(null, slug)} label="Reset password">
          <label>
            Email
            <input name="email" className="input" type="email" required />
          </label>
          <label>
            Recovery code
            <input name="code" className="input" inputMode="numeric" autoComplete="one-time-code" required />
          </label>
          <label>
            New password
            <input
              name="password"
              className="input"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
            />
          </label>
        </PortalForm>
        <p>
          <a href={'/portal/' + slug + '/login'}>Return to sign in</a> ·{' '}
          <a href="/forgot-password">Staff or MFA account recovery</a>
        </p>
      </Card>
    </>
  );
}
