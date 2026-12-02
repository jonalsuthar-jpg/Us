'use client';

/** A game alone on /islegame against three bots: nothing leaves this browser, and a refresh carries on. */
import { IsleStore, SILENT, type IsleSnapshot } from '@us/shared/isle';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { seatsFor } from '../bots';
import { IsleTable } from '../isle-table';
import { useIsleSound } from '../use-isle-sound';
import { getGuest, soloApi } from './guest';
import { Spinner } from './spinner';

const EMPTY: IsleSnapshot = { loaded: false, game: null, seat: -1, partnerHere: false, here: [], botThinking: null };

export function SoloView() {
  const router = useRouter();
  const audio = useIsleSound();
  const [store, setStore] = useState<IsleStore | null>(null);
  useEffect(() => {
    const st = new IsleStore(soloApi, SILENT, getGuest().pid);
    void st.open();
    setStore(st);
    return () => st.close();
  }, []);
  const snap = useSyncExternalStore(
    (fn) => store?.subscribe(fn) ?? (() => {}),
    () => store?.snapshot() ?? EMPTY,
    () => EMPTY,
  );

  const deal = () => void store?.start(seatsFor([{ id: getGuest().pid, name: getGuest().name || 'You', face: getGuest().face }]));
  // The first time, or the last game was someone else's on this browser: a fresh island.
  useEffect(() => {
    if (store && snap.loaded && (!snap.game || snap.seat < 0)) deal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, snap.loaded, snap.game, snap.seat]);

  if (!store || !snap.game || snap.seat < 0) return <Spinner label="Setting up the island" />;
  return (
    <IsleTable
      {...audio}
      state={snap.game.state}
      me={snap.seat}
      botThinking={snap.botThinking}
      onMove={(a) => store.move(snap.seat, a)}
      onNewGame={deal}
      onExit={() => router.push('/islegame')}
    />
  );
}
