/** Shared customer types and labels (safe for client components: no server imports). */

export const CUSTOMER_SEGMENTS = ['standard', 'returning', 'vip', 'lapsed'] as const;
export type CustomerSegment = (typeof CUSTOMER_SEGMENTS)[number];

/** The prototype's "Customer segment" options (Standard, Returning, VIP, Lapsed). */
export const SEGMENT_LABEL: Record<CustomerSegment, string> = {
  standard: 'Standard',
  returning: 'Returning',
  vip: 'VIP',
  lapsed: 'Lapsed',
};

export const CUSTOMER_STATUSES = ['active', 'archived', 'anonymised'] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

/** Minimal search hit (customer.search_minimal): never more than this. */
export interface CustomerHit {
  id: string;
  name: string;
  phoneMasked: string;
}

/** Another record on the same phone number, shown in the duplicate prompts. */
export interface CustomerMatch extends CustomerHit {
  /** Only for callers with customer.view (booking-only roles see active matches without status). */
  status?: CustomerStatus;
}

/**
 * Outcome of create/update (D13-1):
 *  - `created` / `updated` / `unchanged`: saved (or nothing to save);
 *  - `duplicate`: the same name already exists on this number (never saved; open that record instead);
 *  - `phone_in_use`: someone else uses this number (families may share one): confirm to save anyway.
 */
export type CustomerWriteOutcome =
  | {
      status: 'created' | 'updated' | 'unchanged';
      customer: { id: string; name: string; phoneMasked?: string };
    }
  | { status: 'duplicate' | 'phone_in_use'; matches: CustomerMatch[] };

/** A directory row (customer.view). */
export interface CustomerListItem {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  segment: CustomerSegment;
  tags: string[];
  /** Loaded on demand for the profile and editor (not sent with the directory list). */
  notes?: string | null;
  marketingOptIn: boolean;
  marketingOptInAt: string | null;
  preferredBranchId: string | null;
  status: CustomerStatus;
  createdAt: string;
  version: number;
}

/** Short visible reference, like the prototype's C12 ids. */
export function customerRef(id: string): string {
  return `C-${id.replace(/-/g, '').slice(-8).toUpperCase()}`;
}
