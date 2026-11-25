import 'server-only';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export interface DirectoryRow {
  id: string;
  slug: string;
  name: string;
  industry: string;
  plan: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  branches: number;
  members: number;
  owners: { name: string | null; email: string }[];
}

/** Business directory for aal2 platform admins (empty for anyone else: enforced in the database). */
export async function loadDirectory(): Promise<DirectoryRow[]> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('platform_tenant_directory');
  if (error) throw new Error(`platform_tenant_directory failed: ${error.code}`);
  return (data ?? []).map((t) => ({
    id: t.tenant_id,
    slug: t.slug,
    name: t.name,
    industry: t.industry,
    plan: t.plan,
    status: t.status,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
    branches: t.branch_count,
    members: t.member_count,
    owners: Array.isArray(t.owners) ? (t.owners as DirectoryRow['owners']) : [],
  }));
}
