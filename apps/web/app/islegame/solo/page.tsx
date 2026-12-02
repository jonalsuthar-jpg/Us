'use client';

import dynamic from 'next/dynamic';
import { Spinner } from '@/components/isle/public/spinner';

/** three.js and the island load only here, as their own chunk. */
const SoloView = dynamic(() => import('@/components/isle/public/solo-view').then((m) => m.SoloView), {
  ssr: false,
  loading: () => <Spinner label="Opening the island" />,
});

export default function IsleSoloPage() {
  return <SoloView />;
}
