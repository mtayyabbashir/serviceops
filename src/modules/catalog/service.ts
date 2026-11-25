/** Catalogue business logic shared by the pages and by FEAT-014 availability. No framework imports. */

export type ServiceStatus = 'active' | 'archived';
export type ResourceStatus = 'active' | 'maintenance' | 'retired';

export interface ServiceRequirement {
  resourceTypeId: string;
  resourceType: string;
  quantity: number;
}

export interface CatalogService {
  id: string;
  name: string;
  categoryId: string;
  category: string;
  description: string | null;
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  /** Integer paisa (BR-PY-07). */
  pricePaisa: number;
  depositPaisa: number | null;
  onlineBookable: boolean;
  status: ServiceStatus;
  version: number;
  /** Branches that offer the service. */
  branchIds: string[];
  /** Resource types that must be free for the whole blocked interval (BR-BK-07). */
  requirements: ServiceRequirement[];
}

export interface CatalogResource {
  id: string;
  branchId: string;
  name: string;
  resourceTypeId: string;
  resourceType: string;
  capacity: number;
  status: ResourceStatus;
  notes: string | null;
  version: number;
}

/**
 * Minutes a booking blocks the provider/resource: preparation buffer + duration + cleanup buffer
 * (BR-BK-04: the interval [start − before, start + duration + after) must be free).
 */
export function blockedMinutes(
  s: Pick<CatalogService, 'durationMinutes' | 'bufferBeforeMinutes' | 'bufferAfterMinutes'>,
) {
  return s.bufferBeforeMinutes + s.durationMinutes + s.bufferAfterMinutes;
}

/** A service can be booked at a branch when it is active and offered there (BR-BK-01). */
export function isBookableAt(s: Pick<CatalogService, 'status' | 'branchIds'>, branchId: string) {
  return s.status === 'active' && s.branchIds.includes(branchId);
}

/** Only active resources are bookable; maintenance and retired ones are not (BR-BK-07). */
export function isResourceBookable(r: Pick<CatalogResource, 'status'>) {
  return r.status === 'active';
}

/** Services page statistics (prototype `servicesPage()`), over non-archived services. */
export function serviceStats(
  services: readonly Pick<CatalogService, 'status' | 'category' | 'pricePaisa'>[],
) {
  const live = services.filter((s) => s.status === 'active');
  const categories = new Set(live.map((s) => s.category.toLowerCase()));
  const average = live.length ? Math.round(live.reduce((sum, s) => sum + s.pricePaisa, 0) / live.length) : 0;
  return { active: live.length, categories: categories.size, averagePricePaisa: average };
}

/** Prototype `matches()`: case-insensitive substring search over the given values. */
export function matchesSearch(search: string, ...values: (string | number | null | undefined)[]) {
  const q = search.trim().toLowerCase();
  return (
    !q ||
    values.some((v) =>
      String(v ?? '')
        .toLowerCase()
        .includes(q),
    )
  );
}
