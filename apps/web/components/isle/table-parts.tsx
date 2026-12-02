'use client';

/**
 * Pieces of Isle's table: the players' details (PlayerPanel, opened from
 * the banners), and the dice faces and their roll (Die, useDiceFaces) that
 * the table's dice use. The rest of the table is in table-objects.tsx.
 */
import {
  type AwardKind,
  type IsleState,
  type Res,
  type SeatView,
} from '@us/shared/isle';
import {
  Hourglass,
  Layers,
  Route,
  Shield,
  Sparkles,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Bonuses, HeldAwards } from './awards';
import { ReplyBubble, type Shown } from './bubbles';
import { CAPTION, Dots, PointsShield, Portrait, WOOD } from './kit';

/** The dock shows the cards in this order. */
export const HAND_ORDER: Res[] = ['brick', 'wood', 'wool', 'grain', 'ore'];

// ---- Players ---------------------------------------------------------------------------

export function PlayerPanel({
  seats,
  thinking,
  goal,
  state,
  bubbles,
  onAward,
}: {
  seats: SeatView[];
  thinking: number | null;
  goal: number;
  state: IsleState;
  bubbles: Record<number, Shown>;
  onAward: (k: AwardKind) => void;
}) {
  return (
    <div className={cn('pointer-events-auto flex flex-col gap-1.5 rounded-[14px] p-2', WOOD)}>
      <div className="flex items-center justify-between px-1">
        <span className={CAPTION}>Players</span>
        <span className="text-[10px] text-[#FBEFD5]/55">first to {goal}</span>
      </div>
      {seats.map((s) => (
        <SeatRow key={s.seat} s={s} thinking={thinking === s.seat} bubble={bubbles[s.seat]} onAward={onAward} />
      ))}
      <div className="mt-0.5 border-t border-[#E8B84A]/20 pt-1.5">
        <Bonuses state={state} onOpen={onAward} w={22} className="justify-between" />
      </div>
    </div>
  );
}

function SeatRow({ s, thinking, bubble, onAward }: { s: SeatView; thinking: boolean; bubble?: Shown; onAward: (k: AwardKind) => void }) {
  return (
    <div
      data-anchor={`seat-${s.seat}`}
      className={cn(
        'relative rounded-[10px] border py-1.5 pl-1.5 pr-2 text-[#FBEFD5] transition-all duration-300',
        s.turn ? 'border-[#E8B84A] bg-[#E8B84A]/15 shadow-[0_0_18px_-4px_rgba(232,184,74,0.9)]' : 'border-transparent bg-black/15',
      )}
    >
      <div className="flex items-center gap-2">
        <span className="relative">
          <Portrait s={s} size={40} glow={s.turn} />
          <HeldAwards s={s} onOpen={onAward} />
          <ReplyBubble b={bubble} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 truncate font-serif text-[14px] font-bold leading-tight">
            {s.name}
            {thinking ? <Dots /> : s.waiting && !s.turn ? <Hourglass size={11} className="text-[#E8B84A]" /> : null}
          </div>
          <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#FBEFD5]/75">
            <Stat icon={<Layers size={11} />} n={s.cards} hot={s.cards > 7} title={`${s.cards} resource cards${s.cards > 7 ? ' (over 7: at risk on a 7)' : ''}`} />
            <Stat icon={<Sparkles size={11} />} n={s.dev} title={`${s.dev} development cards`} />
            <Stat icon={<Shield size={11} />} n={s.knights} gold={s.army} title={`${s.knights} knights played`} />
            <Stat icon={<Route size={11} />} n={s.road} gold={s.longest} title={`Longest road: ${s.road}`} />
          </div>
          {s.away ? <div className="text-[10px] italic text-[#E8B84A]/80">away, a bot plays for now</div> : null}
        </div>
        <PointsShield n={s.points} size="sm" />
      </div>
    </div>
  );
}

function Stat({ icon, n, hot, gold, title }: { icon: ReactNode; n: number; hot?: boolean; gold?: boolean; title: string }) {
  return (
    <span title={title} className={cn('flex items-center gap-0.5', hot && 'font-bold text-[#FF9B7A]', gold && 'font-bold text-[#F4D27A]')}>
      {icon}
      {n}
    </span>
  );
}


// ---- Actions ---------------------------------------------------------------------------

/** Where the pips sit on a die's face, on a 3×3 grid. */
const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

export function Die({ v, rolling, delay, size = 40, tilt = 0 }: { v: number; rolling: boolean; delay: number; size?: number; tilt?: number }) {
  return (
    <span
      className={cn(
        'grid grid-cols-3 grid-rows-3 gap-[2px] rounded-[22%] bg-gradient-to-br from-[#FFFDF6] via-[#F6EEDB] to-[#D9CBB0] shadow-[0_6px_10px_-4px_rgba(0,0,0,0.7),inset_0_-2px_3px_rgba(0,0,0,0.15),inset_0_2px_2px_rgba(255,255,255,0.9)]',
        rolling && 'animate-[isle-tumble_1.1s_cubic-bezier(.2,.7,.3,1)_both]',
      )}
      style={{ animationDelay: `${delay}ms`, width: size, height: size, padding: size * 0.15, transform: rolling ? undefined : `rotate(${tilt}deg)` }}
    >
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} className="flex items-center justify-center">
          {PIPS[v]!.includes(i) ? <span className={cn('rounded-full', v === 1 ? 'bg-[#B5281F]' : 'bg-[#2B2522]')} style={{ width: size * 0.2, height: size * 0.2 }} /> : null}
        </span>
      ))}
    </span>
  );
}

export { useDiceFaces } from '@us/shared/isle';
