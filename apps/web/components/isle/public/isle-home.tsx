'use client';

/**
 * /islegame: Isle for anyone, no account. A name, then play alone against
 * three bots, make a room and send its code to friends, or join theirs.
 */
import { cleanRoomCode, isleRooms, roomProblem, ROOM_CODE } from '@us/shared/isle';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { getSupabase } from '@/lib/supabase/client';
import { CAPTION, GoldButton, PARCHMENT, PlainButton } from '../kit';
import { FacePicker } from './face-picker';
import { getGuest, setGuestFace, setGuestName, soloGoing } from './guest';

export function IsleHome() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [face, setFace] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [going, setGoing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    setName(getGuest().name);
    setFace(getGuest().face ?? null);
    setGoing(soloGoing());
  }, []);

  const named = name.trim().length > 0;
  const keepName = () => setGuestName(name);

  const make = async () => {
    if (!named || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const room = await isleRooms(getSupabase(), keepName()).create();
      router.push(`/islegame/${room.code}`);
    } catch (e) {
      setProblem(roomProblem(e));
      setBusy(false);
    }
  };

  const join = () => {
    if (!named || !ROOM_CODE.test(code)) return;
    keepName();
    router.push(`/islegame/${code}`);
  };

  return (
    <IsleBackdrop>
      <div className={`w-full max-w-[420px] rounded-[18px] p-6 ${PARCHMENT}`}>
        <h1 className="text-center font-serif text-[40px] font-bold leading-none text-[#5A3A22]">Isle</h1>
        <p className="mt-2 text-center text-[14px] text-[#6B4A2E]">Settle an island, trade with friends and bots, and be first to ten points.</p>

        <label className="mt-6 block font-serif text-[13px] font-bold text-[#5A3A22]" htmlFor="isle-name">
          Your name
        </label>
        <input
          id="isle-name"
          value={name}
          maxLength={16}
          autoComplete="nickname"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => named && keepName()}
          placeholder="What should the table call you?"
          className="mt-1 w-full rounded-[10px] border-2 border-[#8A5E36] bg-[#FFF9EA] px-3 py-2.5 text-[16px] text-[#3B2A1E] outline-none placeholder:text-[#A88A66] focus:border-[#C88E1E]"
        />

        <div className="mt-4">
          <FacePicker face={face} name={name} onPick={(f) => setFace(setGuestFace(f).face ?? null)} />
        </div>

        <div className="mt-5 grid gap-3">
          <GoldButton
            disabled={!named}
            onClick={() => {
              keepName();
              router.push('/islegame/solo');
            }}
          >
            {going ? 'Carry on alone' : 'Play alone'}
          </GoldButton>
          <GoldButton disabled={!named || busy} onClick={() => void make()}>
            {busy ? 'Making a room…' : 'Make a room for friends'}
          </GoldButton>
        </div>

        <div className="mt-6 border-t border-[#8A6420]/40 pt-5">
          <label className="block font-serif text-[13px] font-bold text-[#5A3A22]" htmlFor="isle-code">
            Got a code?
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id="isle-code"
              value={code}
              onChange={(e) => setCode(cleanRoomCode(e.target.value))}
              onKeyDown={(e) => e.key === 'Enter' && join()}
              placeholder="ABC234"
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 rounded-[10px] border-2 border-[#8A5E36] bg-[#FFF9EA] px-3 py-2 text-center font-mono text-[20px] tracking-[0.3em] text-[#3B2A1E] outline-none placeholder:text-[#C9B28F] focus:border-[#C88E1E]"
            />
            <PlainButton disabled={!named || !ROOM_CODE.test(code)} onClick={join}>
              Join
            </PlainButton>
          </div>
        </div>

        {problem ? <p className="mt-4 text-center text-[14px] font-semibold text-[#9A2A1A]">{problem}</p> : null}
        {!named ? <p className="mt-4 text-center text-[13px] text-[#7A5A3A]">Type a name to start.</p> : null}
      </div>
      <p className={`mt-5 ${CAPTION}`}>Up to four people · empty seats are bots</p>
    </IsleBackdrop>
  );
}

/** The candlelit room around the island, for the screens before the table. */
export function IsleBackdrop({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-[radial-gradient(ellipse_at_50%_30%,#3A2414_0%,#140B06_70%)] px-4 py-10">{children}</main>
  );
}
