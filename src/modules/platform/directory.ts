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
  /** Latest owner invitation issued by the platform (FEAT-008b), if any. */
  ownerInvitation: OwnerInvitation | null;
}

export interface OwnerInvitation {
  /** pending | expired | accepted | revoked (pending past its expiry reads as expired). */
  status: string;
  email: string;
  name: string | null;
  expiresAt: string;
  lastSentAt: string;
  sendCount: number;
  /** Outbox status of the latest email (queued, sent, delivered, bounced, failed, ...). */
  delivery: string | null;
}

function ownerInvitation(value: unknown): OwnerInvitation | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.status !== 'string' || typeof v.email !== 'string') return null;
  return {
    status: v.status,
    email: v.email,
    name: typeof v.name === 'string' ? v.name : null,
    expiresAt: String(v.expiresAt ?? ''),
    lastSentAt: String(v.lastSentAt ?? ''),
    sendCount: typeof v.sendCount === 'number' ? v.sendCount : 1,
    delivery: typeof v.delivery === 'string' ? v.delivery : null,
  };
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
    ownerInvitation: ownerInvitation(t.owner_invitation),
  }));
}
