'use client';

import { cleanRoomCode } from '@us/shared/isle';
import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { Spinner } from '@/components/isle/public/spinner';

/** three.js and the island load only here, as their own chunk. */
const RoomView = dynamic(() => import('@/components/isle/public/room-view').then((m) => m.RoomView), {
  ssr: false,
  loading: () => <Spinner label="Opening the island" />,
});

export default function IsleRoomPage() {
  const { code } = useParams<{ code: string }>();
  return <RoomView code={cleanRoomCode(code ?? '')} />;
}
