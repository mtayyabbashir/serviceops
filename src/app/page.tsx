import { redirect } from 'next/navigation';
import { PREVIEW_TENANT_SLUG } from '@/modules/preview/preview';

// Wave 0: send visitors to the foundation preview. FEAT-003 replaces this with login / last tenant.
export default function Home() {
  redirect(`/app/${PREVIEW_TENANT_SLUG}`);
}
