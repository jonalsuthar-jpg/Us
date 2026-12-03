'use client';

/**
 * Phones: whether this is one (a touch screen whose short side is under
 * 500 px), the pieces of the table laid out for its short screen, and the
 * "turn your phone sideways" screen for one held upright.
 *
 * Held sideways, the banners would take a third of the height, so a phone
 * has instead:
 * - along the top, a thin row of chips for the others (portrait, name,
 *   cards, points, bonuses, whose turn);
 * - bottom left, me: my portrait, points and bonuses, by the deck;
 * - the build costs card behind a button on the rail.
 */
import { sameSeat, type AwardKind, type SeatView, type TableView } from '@us/shared/isle';
import { Layers, Smartphone, Sparkles } from 'lucide-react';
import { memo, useEffect, useState } from 'react';
import { cn } from '@/lib/cn';
import { HeldAwards } from './awards';
import { ReplyBubble, type Shown } from './bubbles';
import { Dots, GoldButton, PARCHMENT, PlainButton, PointsShield, Portrait, WOOD } from './kit';

/** The chips' row along the top and the room under it for the prompt. */
export const PHONE_TOP = 52;
export const PHONE_PROMPT = 26;

/** The others, as chips along the top, in turn order from me; tapping one opens the players' details. */
export function PhoneSeats({
  view,
  thinking,
  bubbles,
  onSeat,
  onAward,
}: {
  view: TableView;
  thinking: number | null;
  bubbles: Record<number, Shown>;
  onSeat: () => void;
  onAward: (k: AwardKind) => void;
}) {
  const n = view.seats.length;
  const others = Array.from({ length: n - 1 }, (_, i) => view.seats[(view.me + 1 + i) % n]!);
  return (
    <div className="pointer-events-none flex min-w-0 justify-center gap-1.5">
      {others.map((s) => (
        <SeatChip key={s.seat} s={s} thinking={thinking === s.seat} bubble={bubbles[s.seat]} onTap={onSeat} onAward={onAward} />
      ))}
    </div>
  );
}

const SeatChip = memo(
  function SeatChip({ s, thinking, bubble, onTap, onAward }: { s: SeatView; thinking: boolean; bubble?: Shown; onTap: () => void; onAward: (k: AwardKind) => void }) {
    return (
      <div
        data-anchor={`seat-${s.seat}`}
        className={cn(
          'pointer-events-auto relative flex min-w-0 max-w-[180px] flex-1 items-center gap-1.5 rounded-[12px] py-1 pl-1 pr-1.5',
          WOOD,
          s.turn && 'shadow-[0_0_0_2px_#E8B84A,0_0_14px_-2px_rgba(232,184,74,0.9)]',
        )}
      >
        <button type="button" onClick={onTap} className="flex min-w-0 flex-1 items-center gap-1.5 text-left" aria-label={`${s.name}: ${s.points} points`}>
          <span className="relative">
            <Portrait s={s} size={30} glow={s.turn} />
            <ReplyBubble b={bubble} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1 font-serif text-[12px] font-bold leading-tight text-[#FBEFD5]">
              <span className="truncate">{s.name}</span>
              {thinking ? <Dots /> : null}
            </span>
            <span className="flex items-center gap-1.5 text-[10.5px] text-[#FBEFD5]/75">
              <span className={cn('flex items-center gap-0.5', s.cards > 7 && 'font-bold text-[#FF9B7A]')}>
                <Layers size={10} />
                {s.cards}
              </span>
              <span className="flex items-center gap-0.5">
                <Sparkles size={10} />
                {s.dev}
              </span>
              {s.away ? <span className="italic text-[#E8B84A]/80">away</span> : null}
            </span>
          </span>
        </button>
        <span className="relative">
          <PointsShield n={s.points} size="sm" />
          <HeldAwards s={s} w={13} onOpen={onAward} />
        </span>
      </div>
    );
  },
  (a, b) => sameSeat(a.s, b.s) && a.thinking === b.thinking && a.bubble === b.bubble && a.onTap === b.onTap && a.onAward === b.onAward,
);

/** Me, bottom left: my portrait, points and the bonuses I hold. */
export const PhoneMe = memo(
  function PhoneMe({ s, bubble, onAward }: { s: SeatView; bubble?: Shown; onAward: (k: AwardKind) => void }) {
    return (
      <div data-anchor={`seat-${s.seat}`} className="pointer-events-auto flex items-end gap-1">
        <span className="relative">
          <Portrait s={s} size={44} glow={s.turn} />
          <HeldAwards s={s} w={15} onOpen={onAward} />
          <ReplyBubble b={bubble} />
        </span>
        <PointsShield n={s.points} size="sm" />
      </div>
    );
  },
  (a, b) => sameSeat(a.s, b.s) && a.bubble === b.bubble && a.onAward === b.onAward,
);

/** A phone: a touch screen whose short side is under 500 px. */
export function usePhone(w: number, h: number): { phone: boolean; upright: boolean } {
  const [coarse, setCoarse] = useState(false);
  useEffect(() => {
    const m = window.matchMedia('(pointer: coarse)');
    const on = () => setCoarse(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  const phone = coarse && Math.min(w, h) < 500;
  return { phone, upright: phone && h > w };
}

/**
 * A phone held upright: the table needs it sideways. Where the browser allows
 * (Android Chrome), one tap goes full screen and turns it; otherwise it says to.
 */
export function RotateNotice({ onAnyway }: { onAnyway: () => void }) {
  const [tried, setTried] = useState(false);
  const turn = async () => {
    setTried(true);
    try {
      await document.documentElement.requestFullscreen?.();
      await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape');
    } catch {
      // Not allowed here (iPhone Safari): turning the phone by hand works the same.
    }
  };
  return (
    <div className="absolute inset-0 z-[60] flex items-center justify-center bg-[#140B06]/96 p-6">
      <div className={cn('w-full max-w-[340px] rounded-[18px] p-6 text-center', PARCHMENT)}>
        <Smartphone size={54} className="mx-auto animate-[isle-tilt_2.4s_ease-in-out_infinite] text-[#8A6420]" />
        <h2 className="mt-3 font-serif text-[22px] font-bold">Turn your phone sideways</h2>
        <p className="mt-1 text-[14px] text-[#6B4A2E]">The island and your cards need the width.</p>
        <GoldButton className="mt-4 w-full" onClick={() => void turn()}>
          Full screen
        </GoldButton>
        {tried ? <p className="mt-2 text-[12px] text-[#7A5A3A]">If nothing turned, switch off rotation lock and turn the phone.</p> : null}
        <PlainButton className="mt-2 w-full" onClick={onAnyway}>
          Play upright anyway
        </PlainButton>
      </div>
      <style>{`@keyframes isle-tilt { 0%, 30% { transform: rotate(0deg) } 55%, 100% { transform: rotate(90deg) } }`}</style>
    </div>
  );
}
