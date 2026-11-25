import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { GalleryClient } from './GalleryClient';

export const metadata: Metadata = { title: 'UI components' };

/** Developer component gallery. Never available in production builds. */
export default function UiGalleryPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <GalleryClient />;
}
