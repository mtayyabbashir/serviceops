'use client';
import { CatalogError } from '@/components/catalog/CatalogStates';

export default function ServicesError({ reset }: { error: Error; reset: () => void }) {
  return <CatalogError title="Services & pricing" onRetry={reset} />;
}
