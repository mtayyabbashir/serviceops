'use client';
import { CatalogError } from '@/components/catalog/CatalogStates';

export default function ResourcesError({ reset }: { error: Error; reset: () => void }) {
  return <CatalogError title="Rooms & resources" onRetry={reset} />;
}
