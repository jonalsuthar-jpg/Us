'use client';

/**
 * A room on /islegame/ABC234: up to four people by name, and bots for the
 * empty seats. First the lobby (the code and link to send, who's in, the
 * host's Deal button), then the same table as ours. Someone the game waits
 * on who's been gone a minute is played by a bot until they're back.
 */
import {
  isleRooms,
  IsleStore,
  roomChannel,
  roomProblem,
  type IsleGuest,
  type IsleRoom,
  type IsleSnapshot,
} from '@us/shared/isle';
import { Check, Copy, Crown, Share2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { getSupabase } from '@/lib/supabase/client';
import { BOTS, seatsFor } from '../bots';
import { IsleTable } from '../isle-table';
import { CAPTION, GoldButton, PARCHMENT, PlainButton, Portrait } from '../kit';
import { useIsleSound } from '../use-isle-sound';
import { FacePicker } from './face-picker';
import { getGuest, setGuestFace, setGuestName } from './guest';
import { IsleBackdrop } from './isle-home';
import { Spinner } from './spinner';

const EMPTY: IsleSnapshot = { loaded: false, game: null, seat: -1, partnerHere: false, here: [], botThinking: null };

type Channel = ReturnType<typeof roomChannel>;

export function RoomView({ code }: { code: string }) {
  const router = useRouter();
  const sb = getSupabase();
  const audio = useIsleSound();
  const [guest, setGuest] = useState<IsleGuest | null>(null);
  const [channel, setChannel] = useState<Channel | null>(null);
  /** undefined while looking, null when there's no such room. */
  const [room, setRoom] = useState<IsleRoom | null | undefined>(undefined);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const rooms = useMemo(() => (guest ? isleRooms(sb, guest) : null), [sb, guest]);
  const seated = !!room && !!guest && room.seats.some((s) => s.id === guest.pid);

  const refresh = useCallback(async () => {
    try {
      setRoom(await isleRooms(sb, getGuest()).get(code));
    } catch (e) {
      setProblem(roomProblem(e));
    }
  }, [sb, code]);

  const join = useCallback(
    async (as: string) => {
      const g = setGuestName(as);
      setGuest(g);
      setBusy(true);
      setProblem(null);
      try {
        setRoom(await isleRooms(sb, g).join(code));
        channel?.ping(g.pid);
      } catch (e) {
        setProblem(roomProblem(e));
        void refresh();
      } finally {
        setBusy(false);
      }
    },
    [sb, code, channel, refresh],
  );

  // The room and its channel; a ping from anyone (a join, a deal) and it's fetched again.
  useEffect(() => {
    const g = getGuest();
    setGuest(g);
    setName(g.name);
    const ch = roomChannel(sb, code);
    setChannel(ch);
    const off = ch.onPing(() => void refresh());
    void refresh();
    return () => {
      off();
      ch.close();
    };
  }, [sb, code, refresh]);

  // Opened the link with a name already: straight in, if there's a seat.
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (tried || !room || !guest || seated || !guest.name || room.status !== 'lobby' || room.seats.length >= 4) return;
    setTried(true);
    void join(guest.name);
  }, [tried, room, guest, seated, join]);

  // Seated: the game, kept in step with the others.
  const [store, setStore] = useState<IsleStore | null>(null);
  useEffect(() => {
    if (!seated || !channel || !rooms || !guest) return;
    const st = new IsleStore(rooms.api(code), channel.link, guest.pid, undefined, { takeover: true });
    void st.open().catch(() => {});
    setStore(st);
    return () => {
      st.close();
      setStore(null);
    };
  }, [seated, channel, rooms, guest, code]);
  const snap = useSyncExternalStore(
    (fn) => store?.subscribe(fn) ?? (() => {}),
    () => store?.snapshot() ?? EMPTY,
    () => EMPTY,
  );

  const host = !!room && !!guest && room.host === guest.pid;
  const deal = async () => {
    if (!store || !rooms || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      // Whoever has joined by now.
      const now = await rooms.get(code);
      if (!now) throw new Error('no room');
      await store.start(seatsFor(now.seats));
      setRoom({ ...now, status: 'playing' });
      channel?.ping(guest!.pid);
    } catch (e) {
      setProblem(roomProblem(e));
    } finally {
      setBusy(false);
    }
  };

  if (room === undefined && problem) {
    return (
      <Notice title="Can’t reach the island" link>
        {problem}
      </Notice>
    );
  }
  if (room === undefined || !guest) return <Spinner label="Finding the room" />;

  if (room === null) {
    return (
      <Notice title="No such room" link>
        There’s no room <b className="font-mono tracking-[0.2em]">{code}</b>. It may have ended, or the code is mistyped.
      </Notice>
    );
  }

  if (!seated) {
    if (room.status !== 'lobby') {
      return (
        <Notice title="Already playing" link>
          This room’s game has started without you. Make a room of your own, or ask them for the next one.
        </Notice>
      );
    }
    if (room.seats.length >= 4) {
      return (
        <Notice title="Room full" link>
          Four people are already in this room.
        </Notice>
      );
    }
    return (
      <IsleBackdrop>
        <div className={`w-full max-w-[400px] rounded-[18px] p-6 ${PARCHMENT}`}>
          <p className="text-center font-serif text-[15px] text-[#6B4A2E]">
            {room.seats[0]?.name ?? 'A friend'} asked you to Isle
          </p>
          <h1 className="mt-1 text-center font-mono text-[34px] font-bold tracking-[0.25em] text-[#5A3A22]">{room.code}</h1>
          <label className="mt-5 block font-serif text-[13px] font-bold text-[#5A3A22]" htmlFor="isle-name">
            Your name
          </label>
          <input
            id="isle-name"
            value={name}
            maxLength={16}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && name.trim() && void join(name)}
            className="mt-1 w-full rounded-[10px] border-2 border-[#8A5E36] bg-[#FFF9EA] px-3 py-2.5 text-[16px] text-[#3B2A1E] outline-none focus:border-[#C88E1E]"
          />
          <div className="mt-4">
            <FacePicker face={guest.face} name={name} onPick={(f) => setGuest(setGuestFace(f))} />
          </div>
          <GoldButton className="mt-4 w-full" disabled={!name.trim() || busy} onClick={() => void join(name)}>
            {busy ? 'Joining…' : 'Join the table'}
          </GoldButton>
          {problem ? <p className="mt-3 text-center text-[14px] font-semibold text-[#9A2A1A]">{problem}</p> : null}
        </div>
      </IsleBackdrop>
    );
  }

  if (snap.game && snap.seat >= 0 && store) {
    return (
      <IsleTable
        {...audio}
        state={snap.game.state}
        me={snap.seat}
        botThinking={snap.botThinking}
        onMove={(a) => store.move(snap.seat, a)}
        onNewGame={host ? () => void deal() : undefined}
        onExit={() => router.push('/islegame')}
      />
    );
  }

  // Dealt, and the game is on its way here.
  if (room.status !== 'lobby') return <Spinner label="Setting up the island" />;

  return (
    <Lobby
      room={room}
      me={guest.pid}
      here={snap.here}
      host={host}
      busy={busy}
      problem={problem}
      onDeal={() => void deal()}
      onLeave={() => router.push('/islegame')}
    />
  );
}

function Lobby({
  room,
  me,
  here,
  host,
  busy,
  problem,
  onDeal,
  onLeave,
}: {
  room: IsleRoom;
  me: string;
  here: string[];
  host: boolean;
  busy: boolean;
  problem: string | null;
  onDeal: () => void;
  onLeave: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const url = typeof window === 'undefined' ? '' : `${window.location.origin}/islegame/${room.code}`;
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const copy = () => {
    void navigator.clipboard?.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };
  const share = () => void navigator.share?.({ title: 'Isle', text: `Come and play Isle with me. Room ${room.code}`, url }).catch(() => {});
  const hostName = room.seats.find((s) => s.id === room.host)?.name ?? 'the host';
  const bots = BOTS.slice(0, 4 - room.seats.length);

  return (
    <IsleBackdrop>
      <div className={`w-full max-w-[440px] rounded-[18px] p-6 ${PARCHMENT}`}>
        <p className="text-center font-serif text-[13px] font-bold uppercase tracking-[0.18em] text-[#8A6420]">Room code</p>
        <h1 className="text-center font-mono text-[40px] font-bold leading-tight tracking-[0.25em] text-[#5A3A22]">{room.code}</h1>
        <div className="mt-2 flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate rounded-[8px] bg-[#FFF9EA] px-3 py-2 text-[13px] text-[#6B4A2E] ring-1 ring-[#8A5E36]/40">{url}</span>
          <PlainButton onClick={copy} className="px-3">
            {copied ? <Check size={16} /> : <Copy size={16} />}
            {copied ? 'Copied' : 'Copy'}
          </PlainButton>
          {canShare ? (
            <PlainButton onClick={share} className="px-3">
              <Share2 size={16} />
            </PlainButton>
          ) : null}
        </div>

        <ul className="mt-5 grid gap-2">
          {room.seats.map((s) => (
            <li key={s.id} className="flex items-center gap-3 rounded-[10px] bg-[#FFF9EA] px-3 py-2 ring-1 ring-[#8A5E36]/30">
              <span className="relative">
                <Portrait s={{ color: '#8A6420', bot: false, real: s.name, face: s.face }} size={30} />
                <span
                  className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-[#FFF9EA] ${s.id === me || here.includes(s.id) ? 'bg-[#3E9A4A]' : 'bg-[#BCA27F]'}`}
                  title={s.id === me || here.includes(s.id) ? 'Here' : 'Not here just now'}
                />
              </span>
              <span className="flex-1 truncate font-serif text-[16px] font-bold text-[#3B2A1E]">
                {s.name}
                {s.id === me ? <span className="font-sans text-[13px] font-normal text-[#7A5A3A]"> (you)</span> : null}
              </span>
              {s.id === room.host ? <Crown size={16} className="text-[#C88E1E]" aria-label="Host" /> : null}
            </li>
          ))}
          {bots.map((b) => (
            <li key={b.id} className="flex items-center gap-3 rounded-[10px] border border-dashed border-[#8A5E36]/50 px-3 py-2">
              <span className="opacity-70">
                <Portrait s={{ color: '#8A6420', bot: true, real: b.name, face: b.face }} size={30} />
              </span>
              <span className="flex-1 truncate font-serif text-[16px] text-[#7A5A3A]">{b.name}</span>
              <span className="text-[12px] text-[#8A6A4A]">bot, or a friend</span>
            </li>
          ))}
        </ul>

        <div className="mt-5 grid gap-2">
          {host ? (
            <GoldButton onClick={onDeal} disabled={busy}>
              {busy ? 'Dealing…' : room.seats.length === 1 ? 'Deal (you and three bots)' : `Deal (${room.seats.length} of you${bots.length ? ` and ${bots.length} bot${bots.length > 1 ? 's' : ''}` : ''})`}
            </GoldButton>
          ) : (
            <p className="text-center font-serif text-[15px] text-[#6B4A2E]">Waiting for {hostName} to deal…</p>
          )}
          <PlainButton onClick={onLeave}>Leave</PlainButton>
        </div>
        {problem ? <p className="mt-3 text-center text-[14px] font-semibold text-[#9A2A1A]">{problem}</p> : null}
      </div>
      <p className={`mt-5 text-center ${CAPTION}`}>Send the code or link · up to four people</p>
    </IsleBackdrop>
  );
}

function Notice({ title, children, link }: { title: string; children: React.ReactNode; link?: boolean }) {
  return (
    <IsleBackdrop>
      <div className={`w-full max-w-[400px] rounded-[18px] p-6 text-center ${PARCHMENT}`}>
        <h1 className="font-serif text-[24px] font-bold text-[#5A3A22]">{title}</h1>
        <p className="mt-2 text-[15px] text-[#6B4A2E]">{children}</p>
        {link ? (
          <Link
            href="/islegame"
            className="mt-5 inline-block rounded-[10px] border-2 border-[#FFF6E0] bg-gradient-to-b from-[#F6CF62] to-[#C88E1E] px-5 py-2.5 font-serif text-[15px] font-bold text-[#3B2A1E]"
          >
            To Isle
          </Link>
        ) : null}
      </div>
    </IsleBackdrop>
  );
}
