'use client';

/**
 * The two bonus cards, Longest Road and Largest Army: the painting when it's
 * there (scripts/build-isle-portraits.mjs), else a drawn gold card. Small
 * ones sit tucked behind their holder's portrait and in the Bonuses strip;
 * tapping one opens it big, with its rule and who's closest.
 */
import { AWARD_INFO, awardArtUrl, awardStatus, PLAYER_COLORS, type AwardKind, type IsleState, type SeatView } from '@us/shared/isle';
import { Route, Shield } from 'lucide-react';
import { cn } from '@/lib/cn';
import { CAPTION, Panel, Portrait, WOOD } from './kit';

export const AWARD_KINDS: AwardKind[] = ['longest', 'army'];

/** A bonus card's face at any width (2:3): the painting, or the drawn card with its holder's colour and name. */
export function AwardFace({ kind, w, color, name, className }: { kind: AwardKind; w: number; color?: string; name?: string; className?: string }) {
  const info = AWARD_INFO[kind];
  const art = awardArtUrl('/isle/art', info.art);
  const h = Math.round(w * 1.5);
  const Icon = kind === 'longest' ? Route : Shield;
  const small = w < 60;
  if (art) {
    return (
      <div className={cn('relative overflow-hidden shadow-[0_6px_14px_-6px_rgba(0,0,0,0.7)]', className)} style={{ width: w, height: h, borderRadius: Math.max(3, w * 0.08) }}>
        <img src={art} alt={info.label} draggable={false} className="h-full w-full object-cover" />
        {name && !small ? (
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-1 pb-[6%] pt-[18%] text-center font-serif font-bold text-[#F4D27A]" style={{ fontSize: w * 0.08 }}>
            {name}
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div
      className={cn('relative overflow-hidden border-[#FFF1C4] bg-gradient-to-b from-[#F8D978] to-[#B07A1C] shadow-[0_6px_14px_-6px_rgba(0,0,0,0.7)]', className)}
      style={{ width: w, height: h, borderRadius: Math.max(3, w * 0.09), borderWidth: Math.max(1, w * 0.018), padding: w * 0.045 }}
      title={info.label}
    >
      <div
        className="flex h-full flex-col items-center justify-between border border-[#FFF1C4]/60 bg-[#3A2312]"
        style={{ borderRadius: Math.max(2, w * 0.065), paddingBlock: small ? w * 0.08 : w * 0.09 }}
      >
        {small ? null : (
          <div className="font-bold uppercase tracking-[0.2em] text-[#F4D27A]" style={{ fontSize: w * 0.065 }}>
            +2 points
          </div>
        )}
        <div
          className="flex items-center justify-center rounded-full border-[#F4D27A]"
          style={{ width: w * 0.48, height: w * 0.48, borderWidth: Math.max(1, w * 0.012), background: color ?? '#7A5A2A', marginTop: small ? w * 0.12 : 0 }}
        >
          <Icon size={w * 0.25} color="#FFF8E4" />
        </div>
        {small ? (
          <div className="font-serif font-bold text-[#F4D27A]" style={{ fontSize: w * 0.3 }}>
            +2
          </div>
        ) : (
          <div className="px-1 text-center">
            <div className="font-serif italic text-[#FBEFD5]" style={{ fontSize: w * 0.12 }}>
              {info.label}
            </div>
            {name ? (
              <div className="font-bold text-[#F4D27A]" style={{ fontSize: w * 0.077 }}>
                {name}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

/** The bonus cards a seat holds, small and tilted, tucked behind its portrait. */
export function HeldAwards({ s, w = 18, onOpen }: { s: SeatView; w?: number; onOpen?: (k: AwardKind) => void }) {
  const held = AWARD_KINDS.filter((k) => (k === 'longest' ? s.longest : s.army));
  if (!held.length) return null;
  return (
    <span className="pointer-events-auto absolute -right-1 -top-1 flex">
      {held.map((k, i) => (
        <button
          key={k}
          type="button"
          onClick={() => onOpen?.(k)}
          title={`${AWARD_INFO[k].label} (+2)`}
          className="transition hover:-translate-y-0.5"
          style={{ transform: `rotate(${12 + i * 10}deg)`, marginLeft: i ? -w * 0.45 : 0 }}
        >
          <AwardFace kind={k} w={w} color={s.color} />
        </button>
      ))}
    </span>
  );
}

/** Both bonus cards side by side: lit in their holder's colour, dim while nobody has them. Tap for the card. */
export function Bonuses({ state, onOpen, w = 34, className }: { state: IsleState; onOpen: (k: AwardKind) => void; w?: number; className?: string }) {
  return (
    <div className={cn('flex items-center gap-2', className)}>
      {AWARD_KINDS.map((k) => {
        const holder = k === 'longest' ? state.longest : state.army;
        return (
          <button
            key={k}
            type="button"
            onClick={() => onOpen(k)}
            title={`${AWARD_INFO[k].label}: ${holder == null ? 'nobody yet' : state.players[holder]!.name}`}
            className={cn('flex items-center gap-1.5 rounded-[8px] px-1 py-0.5 text-left transition hover:bg-white/10', holder == null && 'opacity-55 grayscale-[0.6]')}
          >
            <AwardFace kind={k} w={w} color={holder == null ? undefined : PLAYER_COLORS[holder]} />
            <span className="leading-tight">
              <span className="block font-serif text-[12px] font-bold text-[#FBEFD5]">{AWARD_INFO[k].label}</span>
              <span className="block text-[10.5px] text-[#FBEFD5]/65">{holder == null ? 'Nobody yet' : state.players[holder]!.name}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** A bonus card up close: the card, its rule, and where everyone stands. */
export function AwardDetail({ state, me, seats, kind, onClose }: { state: IsleState; me: number; seats: SeatView[]; kind: AwardKind; onClose: () => void }) {
  const info = AWARD_INFO[kind];
  const st = awardStatus(state, me, kind);
  const holder = st.holder == null ? null : seats[st.holder]!;
  const order = seats.map((s) => s.seat).sort((a, b) => st.counts[b]! - st.counts[a]!);
  return (
    <Panel title={info.label} onClose={onClose} width={440}>
      <div className="flex gap-4">
        <AwardFace kind={kind} w={128} color={holder?.color} name={holder?.real} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] leading-snug">{info.rule}</p>
          <p className="mt-2 text-[13px] font-semibold text-[#6B4A2E]">{st.line}</p>
          <p className="mt-1 text-[12px] text-[#7A5A3A]">Worth 2 points while you hold it.</p>
        </div>
      </div>
      <div className={cn('mt-4 rounded-[12px] p-2', WOOD)}>
        <div className={cn('mb-1 px-1', CAPTION)}>{kind === 'longest' ? 'Longest unbroken road' : 'Knights played'}</div>
        {order.map((p) => {
          const s = seats[p]!;
          const n = st.counts[p]!;
          return (
            <div key={p} className="flex items-center gap-2 rounded-[8px] px-1 py-1 text-[#FBEFD5]">
              <Portrait s={s} size={26} />
              <span className="flex-1 truncate font-serif text-[14px] font-bold">{s.name}</span>
              <span className="flex gap-[3px]">
                {Array.from({ length: Math.max(n, info.need) }, (_, i) => (
                  <span key={i} className="h-2.5 w-2.5 rounded-full" style={{ background: i < n ? s.color : 'rgba(255,255,255,0.12)', outline: i === info.need - 1 ? '1px solid #E8B84A' : undefined }} />
                ))}
              </span>
              <span className={cn('w-6 text-right font-bold', st.holder === p ? 'text-[#F4D27A]' : 'text-[#FBEFD5]/80')}>{n}</span>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
