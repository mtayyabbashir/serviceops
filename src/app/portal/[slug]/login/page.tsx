import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { portalLogin } from '@/modules/portal/actions';
import { PortalForm } from '@/components/portal/PortalForm';
import { Card, PageHead } from '@/components/ui/primitives';

export default async function LoginPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const db = await createSupabaseServerClient();
  const { data } = await db.rpc('portal_business', { p_slug: slug });
  if (!data?.length) notFound();
  return (
    <>
      <PageHead title={data[0]!.name} subtitle="Sign in to your customer account" />
      <Card title="Customer sign in">
        <PortalForm action={portalLogin.bind(null, slug)} label="Sign in">
          <label>
            Email
            <input className="input" name="email" type="email" autoComplete="email" required />
          </label>
          <label>
            Password
            <input
              className="input"
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
        </PortalForm>
        <p>
          <a href={'/portal/' + slug + '/signup'}>Create an account</a> ·{' '}
          <a href={'/portal/' + slug + '/forgot-password'}>Forgot password?</a>
        </p>
      </Card>
    </>
  );
}
