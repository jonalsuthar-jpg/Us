'use client';

/**
 * The table on a phone held sideways, laid out for a small screen rather
 * than the laptop's columns shrunk:
 *
 * - along the top, a thin strip: leave and the log, the others as small
 *   portrait chips (points, cards, bonuses, whose turn), then the view and
 *   sound;
 * - bottom left, me: my portrait, points and bonuses;
 * - along the bottom, my cards;
 * - down the right, the dice with Roll / End turn, Trade and Bank, and Build
 *   (which opens the build tray).
 *
 * The island has everything in between. A phone held upright is asked to
 * turn sideways.
 */
import type { AwardKind, SeatView, TableView } from '@us/shared/isle';
import { Hammer, Layers, Smartphone, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn';
import { HeldAwards } from './awards';
import { ReplyBubble, type Shown } from './bubbles';
import { Dots, GoldButton, PARCHMENT, PlainButton, PointsShield, Portrait, WOOD } from './kit';

/** The top strip's height and the gap under it for the prompt. */
export const PHONE_TOP = 54;
export const PHONE_PROMPT = 26;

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

/** The others, as chips along the top; tapping one opens the players' details. */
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
  // In turn order from me, so the next to play is the first chip.
  const n = view.seats.length;
  const others = Array.from({ length: n - 1 }, (_, i) => view.seats[(view.me + 1 + i) % n]!);
  return (
    <div className="pointer-events-auto flex min-w-0 flex-1 justify-center gap-1.5">
      {others.map((s) => (
        <SeatChip key={s.seat} s={s} thinking={thinking === s.seat} bubble={bubbles[s.seat]} onTap={onSeat} onAward={onAward} />
      ))}
    </div>
  );
}

function SeatChip({ s, thinking, bubble, onTap, onAward }: { s: SeatView; thinking: boolean; bubble?: Shown; onTap: () => void; onAward: (k: AwardKind) => void }) {
  return (
    <div
      data-anchor={`seat-${s.seat}`}
      className={cn(
        'relative flex min-w-0 max-w-[190px] flex-1 items-center gap-1.5 rounded-[12px] py-1 pl-1 pr-1.5 transition-all duration-300',
        WOOD,
        s.turn && 'shadow-[0_0_0_2px_#E8B84A,0_0_18px_-2px_rgba(232,184,74,0.9)]',
      )}
    >
      <button type="button" onClick={onTap} className="flex min-w-0 flex-1 items-center gap-1.5 text-left" aria-label={`${s.name}: ${s.points} points`}>
        <span className="relative">
          <Portrait s={s} size={32} glow={s.turn} />
          <ReplyBubble b={bubble} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1 truncate font-serif text-[12.5px] font-bold leading-tight text-[#FBEFD5]">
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
          </span>
        </span>
      </button>
      <span className="relative">
        <PointsShield n={s.points} size="sm" />
        <HeldAwards s={s} w={13} onOpen={onAward} />
      </span>
    </div>
  );
}

/** Me, bottom left: my portrait, points and the bonuses I hold. */
export function PhoneMe({ s, bubble, onAward }: { s: SeatView; bubble?: Shown; onAward: (k: AwardKind) => void }) {
  return (
    <div data-anchor={`seat-${s.seat}`} className="pointer-events-auto absolute bottom-2 left-2 z-10 flex items-end gap-1">
      <span className="relative">
        <Portrait s={s} size={46} glow={s.turn} />
        <HeldAwards s={s} w={16} onOpen={onAward} />
        <ReplyBubble b={bubble} />
      </span>
      <PointsShield n={s.points} size="sm" />
    </div>
  );
}

/** Opens the build tray (and shows whether something can be built now). */
export function BuildButton({ open, ready, onClick }: { open: boolean; ready: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'pointer-events-auto flex w-full items-center justify-center gap-2 rounded-[12px] py-2 font-serif text-[15px] font-bold text-[#FBEFD5]',
        WOOD,
        open && 'ring-2 ring-[#E8B84A]',
      )}
    >
      <Hammer size={16} className={ready ? 'text-[#F6CF62]' : ''} />
      {open ? 'Close' : 'Build'}
    </button>
  );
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
