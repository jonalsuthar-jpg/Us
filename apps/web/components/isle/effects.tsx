'use client';

/**
 * What makes the table feel alive, all read from the game's log so it shows
 * what really happened: cards flying from the lands that paid out into the
 * players' hands, into and out of the bank, across a trade, to a monopoly's
 * winner; a played development card sweeping onto the board; a banner when
 * a new turn starts; and short notes (a trade done, an offer rejected or
 * countered, a card stolen) in the corner.
 */
import { awardsFor, AWARD_MS, BANNER_MS, flightsFor, notesFor, type Award, type IsleNote, type IsleState, type Place } from '@us/shared/isle';
import { Route, Shield } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { devArt, resArt, WOOD } from './kit';

type Point = { x: number; y: number };
type Flight = { id: string; img: string | null; from: Point; to: Point; delay: number; big?: boolean };
type Shown = Award & { at: Point; to: Point | null; color: string; name: string };

/** The middle of a marked element (data-anchor) inside the table, in the table's pixels. */
function anchor(root: HTMLElement, name: string): Point | null {
  const el = root.querySelector(`[data-anchor="${name}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const o = root.getBoundingClientRect();
  return { x: r.left - o.left + r.width / 2, y: r.top - o.top + r.height / 2 };
}

const MAX_LIVE = 14;

export function FlyCards({ state, me, toScreen, seats }: { state: IsleState; me: number; toScreen: (x: number, y: number) => Point | null; seats: { name: string; color: string }[] }) {
  const root = useRef<HTMLDivElement>(null);
  const prev = useRef<IsleState | null>(state);
  const [flights, setFlights] = useState<Flight[]>([]);
  const [awards, setAwards] = useState<Shown[]>([]);

  useEffect(() => {
    const before = prev.current;
    prev.current = state;
    const el = root.current?.parentElement;
    if (!el || !before || before.seed !== state.seed) return;
    const o = el.getBoundingClientRect();
    const at = (p: Place): Point | null => {
      switch (p.at) {
        case 'board':
          return toScreen(p.x, p.y);
        case 'middle':
          return { x: o.width / 2, y: o.height * 0.42 };
        case 'hand':
          return anchor(el, `hand-${p.r}`);
        case 'seat':
          return anchor(el, `seat-${p.p}`);
        default:
          return anchor(el, p.at);
      }
    };
    const add: Flight[] = [];
    for (const f of flightsFor(before, state, me).slice(0, MAX_LIVE)) {
      const from = at(f.from);
      const to = at(f.to);
      if (!from || !to) continue;
      add.push({ id: f.id, img: !f.card ? null : 'res' in f.card ? resArt(f.card.res) : devArt(f.card.dev), from, to, delay: f.delay, big: f.big });
    }
    if (add.length) setFlights((fs) => [...fs, ...add]);
    const won = awardsFor(before, state).filter((a) => a.p != null);
    if (won.length) {
      setAwards((as) => [
        ...as,
        ...won.map((a, i) => ({ ...a, delay: a.delay + i * AWARD_MS, at: { x: o.width / 2, y: o.height * 0.42 }, to: anchor(el, `seat-${a.p}`), color: seats[a.p!]?.color ?? '#7A4C2A', name: seats[a.p!]?.name ?? '' })),
      ]);
    }
  }, [state, me, toScreen, seats]);
  const landed = useCallback((id: string) => setFlights((f) => f.filter((x) => x.id !== id)), []);
  const awarded = useCallback((id: string) => setAwards((a) => a.filter((x) => x.id !== id)), []);

  return (
    <div ref={root} data-fly-layer className="pointer-events-none absolute inset-0 z-[25]">
      {flights.map((f) => (
        <FlyingCard key={f.id} f={f} onDone={landed} />
      ))}
      {awards.map((a) => (
        <AwardCard key={a.id} a={a} onDone={awarded} />
      ))}
    </div>
  );
}

/**
 * Longest road or largest army: the award card zooms up in the middle with a
 * glint across it, holds, then flies off small into its new holder's seat.
 */
function AwardCard({ a, onDone }: { a: Shown; onDone: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const glint = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const dx = (a.to?.x ?? a.at.x) - a.at.x;
    const dy = (a.to?.y ?? a.at.y - 200) - a.at.y;
    const anim = el.animate(
      [
        { transform: 'translate(-50%,-50%) scale(0.3) rotate(-10deg)', opacity: 0 },
        { transform: 'translate(-50%,-50%) scale(1.12) rotate(2deg)', opacity: 1, offset: 0.12 },
        { transform: 'translate(-50%,-50%) scale(1) rotate(0deg)', opacity: 1, offset: 0.2 },
        { transform: 'translate(-50%,-50%) scale(1) rotate(0deg)', opacity: 1, offset: 0.7 },
        { transform: `translate(calc(-50% + ${dx * 0.5}px), calc(-50% + ${dy * 0.5 - 40}px)) scale(0.6) rotate(5deg)`, opacity: 1, offset: 0.85 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.2) rotate(8deg)`, opacity: 0 },
      ],
      { duration: AWARD_MS, delay: a.delay, easing: 'ease-in-out', fill: 'both' },
    );
    const shine = glint.current?.animate(
      [
        { transform: 'translateX(-180px) rotate(20deg)', opacity: 0 },
        { transform: 'translateX(-180px) rotate(20deg)', opacity: 0.6, offset: 0.01 },
        { transform: 'translateX(220px) rotate(20deg)', opacity: 0.6 },
      ],
      { duration: 700, delay: a.delay + AWARD_MS * 0.18, easing: 'ease-in-out', fill: 'both' },
    );
    anim.onfinish = () => onDone(a.id);
    return () => {
      anim.cancel();
      shine?.cancel();
    };
  }, [a, onDone]);
  const Icon = a.what === 'longest' ? Route : Shield;
  return (
    <div ref={ref} className="absolute" style={{ left: a.at.x, top: a.at.y, width: 170, height: 245, opacity: 0 }}>
      <div className="absolute -inset-16 rounded-full bg-[radial-gradient(circle,rgba(255,214,110,0.45),transparent_65%)]" />
      <div className="relative h-full w-full overflow-hidden rounded-[16px] border-[3px] border-[#FFF1C4] bg-gradient-to-b from-[#F8D978] to-[#B07A1C] p-2 shadow-[0_24px_50px_-12px_rgba(0,0,0,0.8)]">
        <div className="flex h-full flex-col items-center justify-between rounded-[11px] border border-[#FFF1C4]/60 bg-[#3A2312] py-4">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#F4D27A]">+2 points</div>
          <div className="flex h-20 w-20 items-center justify-center rounded-full border-2 border-[#F4D27A]" style={{ background: a.color }}>
            <Icon size={42} color="#FFF8E4" />
          </div>
          <div className="text-center">
            <div className="font-serif text-[21px] italic text-[#FBEFD5]">{a.what === 'longest' ? 'Longest Road' : 'Largest Army'}</div>
            <div className="text-[13px] font-bold text-[#F4D27A]">{a.name}</div>
          </div>
        </div>
        <div ref={glint} className="absolute -bottom-10 -top-10 left-1/2 w-8 bg-white/80 opacity-0" />
      </div>
    </div>
  );
}

function FlyingCard({ f, onDone }: { f: Flight; onDone: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const dx = f.to.x - f.from.x;
    const dy = f.to.y - f.from.y;
    // An arc: up and over, a little spin, settling small where it lands.
    const lift = Math.min(120, Math.hypot(dx, dy) * 0.25);
    const frames: Keyframe[] = f.big
      ? [
          { transform: 'translate(0,0) scale(0.6) rotate(-8deg)', opacity: 0 },
          { transform: `translate(${dx * 0.6}px, ${dy * 0.6 - 30}px) scale(2.4) rotate(0deg)`, opacity: 1, offset: 0.45 },
          { transform: `translate(${dx}px, ${dy}px) scale(2.6)`, opacity: 1, offset: 0.75 },
          { transform: `translate(${dx}px, ${dy}px) scale(2.2)`, opacity: 0 },
        ]
      : [
          { transform: 'translate(0,0) scale(0.7) rotate(-6deg)', opacity: 0 },
          { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - lift}px) scale(1.05) rotate(4deg)`, opacity: 1, offset: 0.45 },
          { transform: `translate(${dx}px, ${dy}px) scale(0.8) rotate(0deg)`, opacity: 1, offset: 0.9 },
          { transform: `translate(${dx}px, ${dy}px) scale(0.6)`, opacity: 0 },
        ];
    const a = el.animate(frames, { duration: f.big ? 1300 : 850, delay: f.delay, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'both' });
    a.onfinish = () => onDone(f.id);
    return () => a.cancel();
  }, [f, onDone]);
  return (
    <div ref={ref} className="absolute" style={{ left: f.from.x - 20, top: f.from.y - 30, width: 40, height: 60, opacity: 0 }}>
      {f.img ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={f.img} alt="" className="h-full w-full rounded-[5px] object-contain shadow-[0_8px_14px_-4px_rgba(0,0,0,0.6)]" />
      ) : (
        <div className="h-full w-full rounded-[5px] border-2 border-[#C99A42] bg-[radial-gradient(circle,#7A4C2A,#3A2312)] shadow-[0_8px_14px_-4px_rgba(0,0,0,0.6)]" />
      )}
    </div>
  );
}

// ---- Notes and the turn banner ---------------------------------------------------------

export function Notifications({ state, me, colors, right, top }: { state: IsleState; me: number; colors: string[]; right: number; top: number }) {
  const prev = useRef<IsleState>(state);
  const [notes, setNotes] = useState<IsleNote[]>([]);
  const [banner, setBanner] = useState<{ id: number; text: string; color: string; mine: boolean } | null>(null);

  useEffect(() => {
    const before = prev.current;
    prev.current = state;
    if (before === state) return;
    const fresh = notesFor(before, state, me);
    if (fresh.length) {
      setNotes((n) => [...n, ...fresh].slice(-4));
      setTimeout(() => setNotes((n) => n.filter((x) => !fresh.includes(x))), 3600);
    }
    // A new turn (after the opening): a banner across the board.
    const turned = (before.turn !== state.turn || before.turnNo !== state.turnNo) && state.phase === 'roll';
    if (turned || (before.phase === 'setup' && state.phase === 'roll')) {
      const mine = state.turn === me;
      setBanner({ id: state.n, text: mine ? 'Your turn' : `${state.players[state.turn]!.name}’s turn`, color: colors[state.turn]!, mine });
    }
  }, [state, me, colors]);

  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(() => setBanner(null), BANNER_MS);
    return () => clearTimeout(t);
  }, [banner]);

  return (
    <>
      {banner ? (
        <div key={banner.id} className="pointer-events-none absolute left-1/2 z-[22] animate-[isle-banner_1.4s_ease-out_forwards]" style={{ top: top + 8 }}>
          <div className={cn('flex items-center gap-3 rounded-[14px] px-7 py-3 font-serif text-[26px] font-bold tracking-wide', banner.mine ? 'border-2 border-[#FFF3CF] bg-gradient-to-b from-[#FCE6A2] to-[#E3B24A] text-[#3B2A1E] shadow-[0_14px_30px_-8px_rgba(232,184,74,0.9)]' : cn(WOOD, 'text-[#FBEFD5]'))}>
            <span className="h-4 w-4 rounded-full border-2 border-white/80" style={{ background: banner.color }} />
            {banner.text}
          </div>
        </div>
      ) : null}
      <div className="pointer-events-none absolute z-[22] flex w-[300px] flex-col items-end gap-2" style={{ right, top }}>
        {notes.map((n) => (
          <div
            key={n.id}
            className={cn(
              'flex animate-[isle-toast_3.6s_ease-out_forwards] items-center gap-2 rounded-[12px] border px-3 py-2 text-[13px] font-semibold shadow-[0_10px_20px_-8px_rgba(0,0,0,0.6)]',
              n.tone === 'good' && 'border-[#BFE3A8] bg-[#E9F6DD] text-[#2F5A26]',
              n.tone === 'bad' && 'border-[#F0B8A8] bg-[#FBE6DF] text-[#8A2F1C]',
              n.tone === 'info' && 'border-[#E8D3A6] bg-[#FFF7E2] text-[#3B2A1E]',
            )}
          >
            {n.p != null ? <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colors[n.p] }} /> : null}
            {n.text}
          </div>
        ))}
      </div>
    </>
  );
}

/** A burst of paper confetti over the table, for the end of the game. */
export function Confetti({ pieces = 60 }: { pieces?: number }) {
  const bits = useMemo(
    () =>
      Array.from({ length: pieces }, (_, i) => ({
        left: Math.random() * 100,
        dx: (Math.random() - 0.5) * 300,
        spin: (Math.random() - 0.5) * 900,
        delay: Math.random() * 400,
        dur: 2000 + Math.random() * 1200,
        size: 7 + Math.random() * 8,
        round: Math.random() > 0.6,
        color: ['#E46B8A', '#3FA6A0', '#F3B33D', '#8E6BB8', '#7FB069', '#F6CF62'][i % 6],
      })),
    [pieces],
  );
  return (
    <div className="pointer-events-none fixed inset-0 z-40 overflow-hidden">
      {bits.map((b, i) => (
        <span
          key={i}
          className="absolute top-0 animate-[isle-confetti_var(--dur)_cubic-bezier(.2,.6,.4,1)_both]"
          style={
            {
              left: `${b.left}%`,
              width: b.size,
              height: b.round ? b.size : b.size * 0.45,
              borderRadius: b.round ? 99 : 2,
              background: b.color,
              animationDelay: `${b.delay}ms`,
              '--dur': `${b.dur}ms`,
              '--dx': `${b.dx}px`,
              '--spin': `${b.spin}deg`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}
