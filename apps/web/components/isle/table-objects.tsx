'use client';

/**
 * The table, kept clean: the players as banners along the top, a slim rail
 * of round buttons down the left, and on the table itself the things a real
 * game has lying there: the build costs card and the development deck at the
 * bottom left, the dice at the bottom right beside the two big buttons (Trade,
 * Roll / End turn), and my cards in one slim strip along the bottom.
 */
import { DEV_INFO, RES_INFO, sameSeat, type AwardKind, type BuildOption, type Dev, type IsleState, type Mode, type Res, type SeatView, type TableView } from '@us/shared/isle';
import {
  ArrowLeftRight,
  Bot,
  Castle,
  ChevronLeft,
  Dice5,
  Hammer,
  Hourglass,
  House,
  Map as MapIcon,
  Medal,
  Music,
  Rotate3d,
  Route,
  ScrollText,
  Shield,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { HeldAwards } from './awards';
import { ReplyBubble, type Shown } from './bubbles';
import { CardBack, CostChips, DevCard, Dots, PARCHMENT, Portrait, ResCard, RoundButton, WOOD } from './kit';
import { Die, HAND_ORDER, useDiceFaces } from './table-parts';

const ink = (color: string) => (color === '#EFE8D8' ? '#3B2A1E' : '#FFFFFF');

// ---- The players, along the top ---------------------------------------------------------

/**
 * One player: a framed portrait in their colour with their points on a
 * rosette and their cards (resources, development) as two small cards on its
 * corner; their name on a ribbon of their colour; and under it their longest
 * road and knights, with any bonus card they hold. A gold arrow over whose turn it is.
 */
function PlayerBannerView({
  s,
  thinking,
  bubble,
  onOpen,
  onAward,
}: {
  s: SeatView;
  thinking: boolean;
  bubble?: Shown;
  onOpen: () => void;
  onAward: (k: AwardKind) => void;
}) {
  return (
    <div data-anchor={`seat-${s.seat}`} className="pointer-events-auto relative flex w-[268px] shrink items-start">
      {/* Whose turn: an arrow bobbing over the portrait. */}
      {s.turn ? (
        <span className="absolute -top-[15px] left-[25px] z-10 h-0 w-0 animate-[isle-bob_1.2s_ease-in-out_infinite] border-x-[9px] border-t-[11px] border-x-transparent border-t-[#F6CF62] drop-shadow-[0_2px_2px_rgba(0,0,0,0.6)]" />
      ) : null}
      <button type="button" onClick={onOpen} className="relative z-[2] shrink-0" aria-label={`${s.name}: ${s.points} points`}>
        <Portrait s={s} size={62} glow={s.turn} shape="square" />
        {/* Points on a rosette. */}
        <span
          className="absolute -left-2.5 -top-2.5 flex h-8 w-8 items-center justify-center rounded-full border-2 border-[#FFF3CF] font-serif text-[16px] font-bold shadow-[0_3px_6px_rgba(0,0,0,0.55)]"
          style={{ background: `radial-gradient(circle at 35% 30%, #FCE39A, #D9A846 55%, #9A6E22)`, color: '#3B2A1E' }}
          title={`${s.points} points`}
        >
          {s.points}
        </span>
        {/* Their cards: resources and development, as two small cards on the corner. */}
        <span className="absolute -bottom-3 left-1 flex gap-1">
          <CountCard n={s.cards} tone="res" hot={s.cards > 7} title={`${s.cards} resource cards${s.cards > 7 ? ' (over 7: at risk on a 7)' : ''}`} />
          <CountCard n={s.dev} tone="dev" title={`${s.dev} development cards`} />
        </span>
        <ReplyBubble b={bubble} />
      </button>
      <div className="-ml-1 mt-1.5 min-w-0 flex-1">
        {/* The name on a ribbon of their colour, its end cut like a pennant. */}
        <button
          type="button"
          onClick={onOpen}
          className="flex h-[28px] w-full items-center gap-1.5 pl-3 pr-5 text-left font-serif text-[15px] font-bold shadow-[0_3px_6px_rgba(0,0,0,0.45)] [clip-path:polygon(0_0,100%_0,calc(100%-10px)_50%,100%_100%,0_100%)]"
          style={{ background: `linear-gradient(180deg, ${s.color}, ${s.color} 60%, rgba(0,0,0,0.25))`, color: ink(s.color) }}
        >
          <span className="truncate">{s.name}</span>
          {thinking ? <Dots /> : null}
          {s.bot || s.away ? <Bot size={14} className="ml-auto shrink-0 opacity-80" aria-label={s.away ? 'A bot plays for now' : 'Bot'} /> : null}
        </button>
        {/* Under it: road and knights, and the bonus cards they hold. */}
        <div className={cn('relative mr-3 flex h-[30px] items-center gap-3 rounded-b-[10px] pl-3 pr-2 text-[13px] text-[#FBEFD5]', WOOD)}>
          <span className={cn('flex items-center gap-1', s.longest && 'font-bold text-[#F4D27A]')} title={`Longest road: ${s.road}`}>
            <Route size={13} />
            {s.road}
          </span>
          <span className={cn('flex items-center gap-1', s.army && 'font-bold text-[#F4D27A]')} title={`${s.knights} knights played`}>
            <Shield size={13} />
            {s.knights}
          </span>
          {s.away ? <span className="truncate text-[10.5px] italic text-[#E8B84A]/80">away</span> : null}
          <span className="relative ml-auto h-5 w-8">
            <HeldAwards s={s} w={15} onOpen={onAward} />
          </span>
        </div>
      </div>
    </div>
  );
}

/** Drawn again only when something about them changes (the view rebuilds every seat on every move). */
export const PlayerBanner = memo(
  PlayerBannerView,
  (a, b) => sameSeat(a.s, b.s) && a.thinking === b.thinking && a.bubble === b.bubble && a.onOpen === b.onOpen && a.onAward === b.onAward,
);

function CountCard({ n, tone, hot, title }: { n: number; tone: 'res' | 'dev'; hot?: boolean; title: string }) {
  return (
    <span
      title={title}
      className={cn(
        'flex h-[26px] w-[19px] items-center justify-center rounded-[4px] border font-serif text-[13px] font-bold shadow-[0_2px_4px_rgba(0,0,0,0.55)]',
        tone === 'res' ? 'border-[#8A6420] bg-gradient-to-b from-[#FFF7E2] to-[#E6CE98] text-[#3B2A1E]' : 'border-[#3A2360] bg-gradient-to-b from-[#9A7BD0] to-[#5B3E92] text-white',
        hot && 'border-[#B53A2A] text-[#B53A2A]',
      )}
    >
      {n}
    </span>
  );
}

// ---- The rail down the left ------------------------------------------------------------

export function SideRail({
  top,
  muted,
  music,
  showLog,
  onExit,
  onLog,
  onTop,
  onAwards,
  onToggleSound,
  onToggleMusic,
  costs,
  onCosts,
}: {
  top: boolean;
  muted: boolean;
  music: boolean;
  showLog: boolean;
  onExit?: () => void;
  onLog: () => void;
  onTop: () => void;
  onAwards: () => void;
  onToggleSound?: () => void;
  onToggleMusic?: () => void;
  /** A phone: the build costs card, behind a button (where paid cards fly to). */
  costs?: boolean;
  onCosts?: () => void;
}) {
  return (
    <div className="pointer-events-auto flex flex-col gap-2">
      {onExit ? (
        <RoundButton label="Leave the table" onClick={onExit}>
          <ChevronLeft size={21} />
        </RoundButton>
      ) : null}
      <RoundButton label="Game log" onClick={onLog} active={showLog}>
        <ScrollText size={18} />
      </RoundButton>
      {onCosts ? (
        <span data-anchor="bank">
          <RoundButton label="Build costs" onClick={onCosts} active={costs}>
            <Hammer size={18} />
          </RoundButton>
        </span>
      ) : null}
      <RoundButton label="Bonus cards" onClick={onAwards}>
        <Medal size={18} />
      </RoundButton>
      <RoundButton label={top ? 'Tilted view' : 'Top view'} onClick={onTop} active={top}>
        {top ? <Rotate3d size={18} /> : <MapIcon size={18} />}
      </RoundButton>
      {onToggleSound ? (
        <RoundButton label={muted ? 'Sound on' : 'Sound off'} onClick={onToggleSound}>
          {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
        </RoundButton>
      ) : null}
      {onToggleMusic && !muted ? (
        <RoundButton label={music ? 'Music off' : 'Music on'} onClick={onToggleMusic} active={music}>
          <Music size={17} className={music ? '' : 'opacity-40'} />
        </RoundButton>
      ) : null}
    </div>
  );
}

// ---- What's happening ---------------------------------------------------------------------

/** What to do now, written over the island: no box, just the words. */
export function TablePrompt({ view, thinking }: { view: TableView; thinking: boolean }) {
  const mine = !!(view.marks || view.canRoll || view.canEnd || view.discard > 0 || view.incoming);
  return (
    <div className="pointer-events-none text-center font-serif text-[22px] font-bold leading-tight [text-shadow:0_2px_0_rgba(0,0,0,0.65),0_0_14px_rgba(0,0,0,0.7)]" style={{ color: mine ? '#FCE39A' : '#FBEFD5' }}>
      {view.prompt}
      {thinking ? <Dots /> : null}
    </div>
  );
}

// ---- On the table: build costs, the deck, the dice ------------------------------------------

const BUILD_ICON = { road: Route, settle: House, city: Castle, dev: Sparkles } as const;
const BUILD_NAME = { road: 'Road', settle: 'Town', city: 'City', dev: 'Development' } as const;
const BUILD_POINTS = { road: '0', settle: '1', city: '2', dev: '?' } as const;

/**
 * The build costs card, lying on the table: each thing, what it costs (what
 * I'm short of faded), how many I have left and what it's worth. A row I can
 * afford glows; tapping it starts building it (a development card is bought at once).
 */
export function BuildCard({ view, mode, onPick }: { view: TableView; mode: Mode; onPick: (what: BuildOption['what']) => void }) {
  return (
    <div data-anchor="bank" className={cn('pointer-events-auto w-[236px] -rotate-[2deg] rounded-[12px] p-2.5 pt-2', PARCHMENT)}>
      <div className="mb-1 text-center font-serif text-[15px] font-bold uppercase tracking-[0.14em] text-[#5A3A22]">Build costs</div>
      <div className="flex flex-col gap-[3px]">
        {view.build.map((b) => {
          const Icon = BUILD_ICON[b.what];
          const on = mode.k === 'build' && mode.what === b.what;
          return (
            <button
              key={b.what}
              type="button"
              disabled={!b.ok}
              onClick={() => onPick(b.what)}
              title={b.why ?? (on ? 'Tap again to stop' : b.what === 'dev' ? 'Buy a development card' : `Build a ${BUILD_NAME[b.what].toLowerCase()}`)}
              className={cn(
                'flex items-center gap-1.5 rounded-[7px] border px-1.5 py-[3px] text-left transition',
                on
                  ? 'border-[#8A6420] bg-gradient-to-b from-[#F6CF62] to-[#D9A846]'
                  : b.ok
                    ? 'border-[#C88E1E]/60 bg-[#FFF3CF] shadow-[0_0_10px_-2px_rgba(232,184,74,0.9)] hover:bg-[#FFE9A8] active:scale-[0.98]'
                    : 'cursor-not-allowed border-transparent opacity-70',
              )}
            >
              <Icon size={14} className="shrink-0 text-[#5A3A22]" />
              <span className="w-[74px] shrink-0 font-serif text-[13px] font-bold leading-none text-[#3B2A1E]">
                {BUILD_NAME[b.what]}
                <span className="block text-[9.5px] font-normal text-[#7A5A3A]">
                  {b.what === 'dev' ? `${b.left} in deck` : `${b.left} left`} · {BUILD_POINTS[b.what]} pt
                </span>
              </span>
              <span className="ml-auto">
                <CostChips cost={b.cost} missing={b.missing} />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The development deck, face down: how many are left; when I can buy one it lifts and glows, and a tap buys it. */
export function DevDeck({ view, onBuy }: { view: TableView; onBuy: () => void }) {
  const buy = view.build.find((b) => b.what === 'dev');
  const can = !!buy?.ok;
  return (
    <button
      type="button"
      data-anchor="deck"
      onClick={onBuy}
      disabled={!can}
      title={can ? 'Buy a development card (1 wool, 1 grain, 1 ore)' : (buy?.why ?? 'Development cards')}
      className={cn('pointer-events-auto relative rotate-[7deg] transition duration-200', can ? 'hover:-translate-y-1.5 hover:rotate-[4deg]' : 'cursor-default')}
    >
      <CardBack size="md" className="absolute left-[3px] top-[3px] opacity-70" />
      <CardBack size="md" className={cn('relative', can && 'shadow-[0_0_0_2px_#E8B84A,0_0_20px_2px_rgba(232,184,74,0.7)]')} n={view.deck} />
    </button>
  );
}

/** The dice lying on the table, with the last roll. */
export function TableDice({ state }: { state: IsleState }) {
  const { faces, rolling } = useDiceFaces(state);
  const total = state.dice ? state.dice[0] + state.dice[1] : null;
  return (
    <div className="pointer-events-none flex flex-col items-center gap-1" data-anchor="dice">
      <div className="flex items-end gap-3">
        <Die v={faces[0]} rolling={rolling} delay={0} size={46} tilt={-12} />
        <span className="mb-2">
          <Die v={faces[1]} rolling={rolling} delay={60} size={46} tilt={9} />
        </span>
      </div>
      <span className={cn('h-4 font-serif text-[13px] font-bold [text-shadow:0_1px_2px_rgba(0,0,0,0.8)]', total === 7 && !rolling ? 'text-[#FF8A70]' : 'text-[#F6CF62]')}>
        {rolling ? 'Rolling…' : total ? (total === 7 ? '7: the robber!' : `Rolled ${total}`) : ''}
      </span>
    </div>
  );
}

/** The two big buttons in the corner: Trade (the players or the bank), and Roll or End turn. */
export function TurnButtons({ view, trading, onTrade, onRoll, onEnd }: { view: TableView; trading: boolean; onTrade: () => void; onRoll: () => void; onEnd: () => void }) {
  return (
    <div className="pointer-events-auto flex items-end gap-2.5">
      <BigButton label="Trade" onClick={onTrade} disabled={!view.canTrade} tone="wood" active={trading}>
        <ArrowLeftRight size={26} />
      </BigButton>
      {view.canRoll ? (
        <BigButton label="Roll" onClick={onRoll} tone="gold">
          <Dice5 size={30} />
        </BigButton>
      ) : (
        <BigButton label="End turn" onClick={onEnd} disabled={!view.canEnd} tone={view.canEnd ? 'green' : 'wood'}>
          <Hourglass size={26} />
        </BigButton>
      )}
    </div>
  );
}

function BigButton({
  label,
  onClick,
  disabled,
  tone,
  active,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone: 'wood' | 'gold' | 'green';
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={cn(
        'flex h-[84px] w-[84px] flex-col items-center justify-center gap-1 rounded-[16px] border-2 font-serif text-[13px] font-bold transition active:scale-95',
        tone === 'gold' && 'animate-[isle-glow_1.6s_ease-in-out_infinite] border-[#FFF3CF] bg-gradient-to-b from-[#FCE39A] to-[#C88E1E] text-[#3B2A1E]',
        tone === 'green' && 'border-[#D8F0C8] bg-gradient-to-b from-[#7DBB6B] to-[#3F7A34] text-white shadow-[0_8px_16px_-6px_rgba(0,0,0,0.7)]',
        tone === 'wood' && cn(WOOD, 'text-[#FBEFD5]'),
        active && 'ring-2 ring-[#E8B84A]',
        disabled && 'cursor-not-allowed opacity-45',
      )}
    >
      {children}
      {label}
    </button>
  );
}

// ---- My cards ------------------------------------------------------------------------------

/**
 * My cards in one slim strip along the bottom: each kind with its count
 * (tap to pick it for a trade), then my development cards (tap to look at one).
 */
export function HandStrip({
  view,
  color,
  picked,
  onPick,
  onOpenDev,
}: {
  view: TableView;
  color: string;
  picked: Partial<Record<Res, boolean>>;
  onPick: (r: Res) => void;
  onOpenDev: (d: Dev) => void;
}) {
  const [bump, setBump] = useState<Partial<Record<Res, number>>>({});
  const last = useRef(view.hand);
  useEffect(() => {
    const up: Partial<Record<Res, number>> = {};
    for (const r of HAND_ORDER) if (view.hand[r] > last.current[r]) up[r] = Date.now();
    last.current = view.hand;
    if (Object.keys(up).length) setBump((b) => ({ ...b, ...up }));
  }, [view.hand]);
  const total = HAND_ORDER.reduce((n, r) => n + view.hand[r], 0);
  return (
    <div className="pointer-events-auto flex items-end gap-2">
      <div className={cn('relative flex items-end gap-2 rounded-t-[16px] px-3 pb-1.5 pt-2.5', WOOD)} style={{ boxShadow: `inset 0 3px 0 ${color}` }}>
        {HAND_ORDER.map((r) => {
          const n = view.hand[r];
          return (
            <div key={`${r}${bump[r] ?? ''}`} data-anchor={`hand-${r}`} className={cn('flex flex-col items-center gap-0.5', bump[r] && 'animate-[isle-pop_0.5s_ease-out]')}>
              <ResCard r={r} size="sm" dim={!n} picked={!!picked[r] && n > 0} onClick={n ? () => onPick(r) : undefined} title={`${RES_INFO[r].label}: ${n}${n ? ' (select to trade)' : ''}`} />
              <span className={cn('font-serif text-[14px] font-bold leading-none', n ? 'text-[#F6CF62]' : 'text-[#FBEFD5]/35')}>{n}</span>
            </div>
          );
        })}
        <span
          className={cn('absolute -top-2.5 right-2 rounded-full px-2 text-[10.5px] font-bold', total > 7 ? 'bg-[#B53A2A] text-white' : 'bg-[#2E1C0E] text-[#FBEFD5]/75')}
          title={total > 7 ? 'Over 7: on a 7 you give back half' : `${total} cards in hand`}
        >
          {total}
        </span>
      </div>
      {view.dev.length ? (
        <div data-anchor="dev-hand" className={cn('flex items-end rounded-t-[16px] px-2.5 pb-1.5 pt-2.5', WOOD)}>
          {view.dev.map((d, i) => (
            <div key={d.card} className="relative" style={{ marginLeft: i ? -22 : 0, zIndex: i }}>
              <DevCard d={d.card} size="sm" n={d.ready + d.fresh} glow={d.playable} onClick={() => onOpenDev(d.card)} title={`${DEV_INFO[d.card].label}${d.why ? `: ${d.why}` : ': ready to play'}`} />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ---- What I can build now -----------------------------------------------------------------

/** A piece, drawn in my colour: a road plank, a town, a city, or the back of a development card. */
export function PieceIcon({ what, color, size = 40 }: { what: BuildOption['what']; color: string; size?: number }) {
  const edge = 'rgba(0,0,0,0.55)';
  const shine = 'rgba(255,255,255,0.35)';
  return (
    <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden className="drop-shadow-[0_3px_3px_rgba(0,0,0,0.55)]">
      {what === 'road' ? (
        <g transform="rotate(-28 20 20)">
          <rect x="4" y="15" width="32" height="10" rx="2.5" fill={color} stroke={edge} strokeWidth="1.5" />
          <rect x="6" y="16.5" width="28" height="2.5" rx="1" fill={shine} />
        </g>
      ) : what === 'settle' ? (
        <g>
          <path d="M8 19 20 8l12 11v14H8z" fill={color} stroke={edge} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M10 19 20 10l10 9" fill="none" stroke={shine} strokeWidth="2" />
          <rect x="17" y="25" width="6" height="8" rx="1" fill={edge} />
        </g>
      ) : what === 'city' ? (
        <g>
          <path d="M4 33V19l8-7 8 7v14z" fill={color} stroke={edge} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M19 33V10h3V7h3v3h3V7h3v3h3v23z" fill={color} stroke={edge} strokeWidth="1.5" strokeLinejoin="round" />
          <rect x="24" y="22" width="5" height="11" rx="1" fill={edge} />
          <path d="M6 19l6-5 6 5" fill="none" stroke={shine} strokeWidth="2" />
        </g>
      ) : (
        <g>
          <rect x="10" y="5" width="20" height="30" rx="3" fill="#5A3A20" stroke="#C99A42" strokeWidth="2" />
          <path d="M20 12l6 3.5v7L20 26l-6-3.5v-7z" fill="none" stroke="#E8B84A" strokeWidth="1.6" />
        </g>
      )}
    </svg>
  );
}

const TRAY_NAME = { road: 'Road', settle: 'Town', city: 'City', dev: 'Card' } as const;
/** Biggest first, as they'd be worth most. */
const TRAY_ORDER: BuildOption['what'][] = ['city', 'settle', 'road', 'dev'];

/**
 * On my turn, what I can build right now, as big buttons in my colour that
 * slide in beside the turn's buttons. Tapping one starts building it (the
 * board lights where it can go; tap again to stop); a card is bought at once.
 * It can be folded away to a small tab for the rest of the turn.
 */
export function BuildTray({
  view,
  mode,
  color,
  folded,
  onFold,
  onPick,
}: {
  view: TableView;
  mode: Mode;
  color: string;
  folded: boolean;
  onFold: (folded: boolean) => void;
  onPick: (what: BuildOption['what']) => void;
}) {
  const can = TRAY_ORDER.map((w) => view.build.find((b) => b.what === w)!).filter((b) => b.ok || (mode.k === 'build' && mode.what === b.what));
  if (!can.length) return null;
  if (folded) {
    return (
      <button
        type="button"
        onClick={() => onFold(false)}
        className={cn('pointer-events-auto flex items-center gap-1.5 rounded-l-[12px] rounded-r-[6px] py-2 pl-3 pr-2.5 font-serif text-[14px] font-bold text-[#F6CF62] animate-[isle-tray-in_0.25s_ease-out]', WOOD)}
      >
        <House size={15} /> Build · {can.length}
      </button>
    );
  }
  return (
    <div className={cn('pointer-events-auto relative flex flex-col gap-1.5 rounded-[16px] p-2 pt-6 animate-[isle-tray-in_0.35s_cubic-bezier(.2,.9,.3,1.2)]', WOOD)}>
      <span className="absolute left-2.5 top-1.5 font-serif text-[11px] font-bold uppercase tracking-[0.16em] text-[#E8B84A]/90">You can build</span>
      <button type="button" onClick={() => onFold(true)} aria-label="Fold the build tray" className="absolute right-1.5 top-1 rounded-full px-1.5 text-[16px] leading-none text-[#FBEFD5]/60 hover:text-[#FBEFD5]">
        ×
      </button>
      {can.map((b) => {
        const on = mode.k === 'build' && mode.what === b.what;
        return (
          <button
            key={b.what}
            type="button"
            onClick={() => onPick(b.what)}
            title={on ? 'Tap again to stop' : b.what === 'dev' ? 'Buy a development card' : `Build a ${TRAY_NAME[b.what].toLowerCase()}`}
            className={cn(
              'flex w-[188px] items-center gap-2 rounded-[12px] border-2 px-2 py-1.5 text-left transition active:scale-[0.97]',
              on
                ? 'border-[#FFF3CF] bg-gradient-to-b from-[#FCE39A] to-[#C88E1E] text-[#3B2A1E]'
                : 'border-[#E8B84A]/60 bg-black/25 text-[#FBEFD5] shadow-[0_0_14px_-3px_rgba(232,184,74,0.8)] hover:bg-black/10',
            )}
          >
            <PieceIcon what={b.what} color={color} size={40} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="font-serif text-[16px] font-bold leading-tight">{on ? 'Choose a spot' : TRAY_NAME[b.what]}</span>
                {on ? null : <span className="shrink-0 text-[10px] text-[#FBEFD5]/60">{b.left} left</span>}
              </span>
              {on ? <span className="block text-[10.5px] font-semibold">tap again to stop</span> : <span className="mt-0.5 flex"><CostChips cost={b.cost} /></span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
