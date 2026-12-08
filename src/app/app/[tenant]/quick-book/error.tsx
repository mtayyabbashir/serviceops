'use client';
import { CatalogError } from '@/components/catalog/CatalogStates';

export default function BookingError({ reset }: { error: Error; reset: () => void }) {
  return <CatalogError title="Quick booking" onRetry={reset} />;
}
