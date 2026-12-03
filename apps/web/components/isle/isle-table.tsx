'use client';

/**
 * Isle's table on the web. The island fills the middle and is the first
 * thing you see; around it, never over it:
 *
 * - along the top, whose turn it is, their points, the round and what's
 *   happening, with the log, view and sound switches;
 * - down the left, the four players (points, cards, development cards,
 *   knights, road, and the two bonuses);
 * - down the right, what I can build (each with its cost and what I'm short
 *   of), trading with the players or the bank, and what the bank has left;
 * - along the bottom, the dice with Roll and End turn, my resource cards and,
 *   apart from them, my development cards.
 *
 * Panels open over the board for trading, a development card up close,
 * giving back cards on a 7, choosing who to rob, and the end of the game.
 * Cards fly where the game sends them, and short notes say what happened.
 *
 * It only draws a game state and hands moves to onMove; IsleView connects
 * it to the game both phones share, and the lab drives it with a local one.
 */
import { Canvas } from '@react-three/fiber';
import type { Quality } from '@us/shared/house';
import {
  canBuildNow,
  cuesFor,
  GOAL,
  hexArtAt,
  IDLE,
  IsleBoard,
  IslePerf,
  pickMark,
  settleMode,
  tableView,
  tapBoard,
  TOPOLOGY,
  type Dev,
  type Hand,
  type AwardKind,
  type BuildOption,
  type Inset,
  type IsleAction,
  type IsleBoardApi,
  type IsleSound,
  type IsleState,
  type IsleStats,
  type Mode,
  type Picked,
  type Res,
} from '@us/shared/isle';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { DevCardDialog, ResourceChooser } from './dev-cards';
import { FlyCards, Notifications } from './effects';
import { AdaptiveResolution, gpuFit, startDpr } from './gpu';
import { AwardDetail } from './awards';
import { useBubbles } from './bubbles';
import { IsleKeyframes, IslePhotos } from './kit';
import { PHONE_PROMPT, PHONE_TOP, PhoneMe, PhoneSeats, RotateNotice, usePhone } from './phone-table';
import { BuildCard, BuildTray, DevDeck, HandStrip, PlayerBanner, SideRail, TableDice, TablePrompt, TurnButtons } from './table-objects';
import { DiscardPanel, Log, Results, StealPanel } from './panels';
import { PlayerPanel } from './table-parts';
import { AnsweredOffer, IncomingOffer, TradePanel, type TradeTab } from './trade';

export interface IsleTableProps {
  state: IsleState;
  me: number;
  /** Makes a move; returns why not, or null. */
  onMove: (a: IsleAction) => string | null;
  botThinking?: number | null;
  quality?: Quality;
  onNewGame?: () => void;
  onExit?: () => void;
  sound?: IsleSound | null;
  /** All sound off. */
  muted?: boolean;
  /** The tune. */
  music?: boolean;
  onToggleSound?: () => void;
  onToggleMusic?: () => void;
  /** The two of us: our profile photos by profile id, for our portraits. */
  photos?: Record<string, string | null>;
}

/** The tiles' pictures, from public/isle/hex (scripts/build-isle-hexes.mjs). */
const HEX_ART = hexArtAt('/isle/hex');

/** The banners along the top, the prompt under them, and the rail down the left, at full size. */
const BANNERS_H = 112;
const PROMPT_H = 40;
const RAIL_W = 56;
const NO_PHOTOS: Record<string, string | null> = {};
const GAP = 12;

/** The trade panel, when open: which tab, or a counter to someone's offer. */
type Trading = { tab: TradeTab; counter?: boolean } | null;

export function IsleTable({
  state,
  me,
  onMove,
  botThinking = null,
  quality: askedQuality,
  onNewGame,
  onExit,
  sound = null,
  muted = false,
  music = true,
  onToggleSound,
  onToggleMusic,
  photos = NO_PHOTOS,
}: IsleTableProps) {
  // What this computer's graphics can take (see gpu.tsx): asked once, before the board first draws.
  const [fit] = useState(gpuFit);
  const quality = askedQuality ?? fit.quality;
  const [dpr, setDpr] = useState(() => startDpr(fit));
  const [mode, setMode] = useState<Mode>(IDLE);
  const live = settleMode(state, me, mode);
  const view = useMemo(() => tableView(state, me, live), [state, me, live]);
  const [problem, setProblem] = useState<{ text: string; at: number } | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [top, setTop] = useState(false);
  const [hover, setHover] = useState<Picked | null>(null);
  const [trading, setTrading] = useState<Trading>(null);
  const [devOpen, setDevOpen] = useState<Dev | null>(null);
  const [picked, setPicked] = useState<Partial<Record<Res, boolean>>>({});
  const [award, setAward] = useState<AwardKind | null>(null);
  const bubbles = useBubbles(state);
  const api = useRef<IsleBoardApi | null>(null);
  const colors = useMemo(() => view.seats.map((s) => s.color), [view.seats]);
  const seatNames = useMemo(() => view.seats.map((s) => ({ name: s.name, color: s.color })), [view.seats]);
  // The game won: the camera glides to the winner's best piece while the confetti falls.
  const over = view.over;
  useEffect(() => {
    if (!over || state.winner == null) return;
    const towns = state.towns.flatMap((t, v) => (t?.p === state.winner ? [{ v, city: t.city }] : []));
    const best = towns.find((t) => t.city) ?? towns[0];
    if (best) api.current?.focus(TOPOLOGY.verts[best.v]!.x, TOPOLOGY.verts[best.v]!.y);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over]);
  // ?perf=1: a small panel with the frame rate, draw calls and what's on the GPU.
  const [perf] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('perf'));
  const [stats, setStats] = useState<IsleStats | null>(null);
  const stealH = live.k === 'steal' ? live.h : null;
  const boardHover = useMemo<Picked | null>(() => (stealH != null ? { kind: 'hex', i: stealH } : hover), [stealH, hover]);

  useEffect(() => {
    if (live !== mode) setMode(live);
  }, [live, mode]);
  useEffect(() => {
    if (!problem) return;
    const t = setTimeout(() => setProblem(null), 2600);
    return () => clearTimeout(t);
  }, [problem]);
  // Panels that no longer fit the game close: a counter to an offer that's gone, a trade once the turn moves on.
  useEffect(() => {
    if (trading?.counter && !view.incoming) setTrading(null);
    else if (trading && !trading.counter && !view.canTrade && !view.outgoing) setTrading(null);
  }, [trading, view.incoming, view.canTrade, view.outgoing]);
  // Cards picked in the hand drop once they're gone.
  useEffect(() => {
    setPicked((p) => (Object.keys(p).some((r) => p[r as Res] && !view.hand[r as Res]) ? {} : p));
  }, [view.hand]);

  // What just happened, heard: each cue at its moment (a roll's chime once the dice land).
  const heard = useRef<IsleState | null>(null);
  const cueTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const cues = cuesFor(heard.current, state, me);
    heard.current = state;
    for (const c of cues) {
      const t = setTimeout(() => {
        cueTimers.current.delete(t);
        sound?.play(c.name, c.volume);
      }, c.at * 1000);
      cueTimers.current.add(t);
    }
  }, [state, me, sound]);
  useEffect(() => {
    const timers = cueTimers.current;
    return () => timers.forEach(clearTimeout);
  }, []);
  // The tune, when it's on.
  useEffect(() => {
    if (!sound) return;
    sound.setMaster(muted ? 0 : 1);
    sound.loop('music', music ? 0.4 : 0);
  }, [sound, muted, music]);

  const move = useCallback(
    (a: IsleAction) => {
      sound?.play('click', 0.3);
      let why: string | null;
      try {
        why = onMove(a);
      } catch (e) {
        console.warn('[isle] move failed', e);
        why = 'That didn’t work. Try again';
      }
      if (why) setProblem({ text: why, at: Date.now() });
      return !why;
    },
    [onMove, sound],
  );

  const onReady = useCallback((a: IsleBoardApi) => {
    api.current = a;
  }, []);
  const toScreen = useCallback((x: number, y: number) => {
    const a = api.current;
    if (!a || typeof window === 'undefined') return null;
    const p = a.toScreen(x, y);
    return { x: ((p.x + 1) / 2) * window.innerWidth, y: ((1 - p.y) / 2) * window.innerHeight };
  }, []);

  const pickAt = (ndcX: number, ndcY: number) => {
    const at = api.current?.pick(ndcX, ndcY);
    return at && view.marks ? pickMark(view.marks, at.x, at.y) : null;
  };
  const tap = (ndcX: number, ndcY: number) => {
    const r = tapBoard(state, me, live, pickAt(ndcX, ndcY));
    if (r.action) move(r.action);
    if (r.mode) setMode(r.mode);
    setHover(null);
  };
  const point = (ndcX: number, ndcY: number) => {
    const p = view.marks ? pickAt(ndcX, ndcY) : null;
    setHover((h) => (h?.kind === p?.kind && h?.i === p?.i ? h : p));
  };

  // The strip of my cards decides how much room the board has at the bottom.
  const dock = useRef<HTMLDivElement>(null);
  const [dockH, setDockH] = useState(120);
  useEffect(() => {
    const el = dock.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setDockH(el.getBoundingClientRect().height));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // One layout on every screen held sideways, scaled to it; a phone held upright is asked to turn.
  const screen = useScreen();
  const { phone: onPhone, upright } = usePhone(screen.w, screen.h);
  const [anyway, setAnyway] = useState(false);
  const ui = onPhone
    ? Math.max(0.55, Math.min(0.78, screen.h / 520, screen.w / 1150))
    : Math.max(0.55, Math.min(1, screen.w / 1500, screen.h / 860));
  // A phone has a thin row of chips along the top instead of the banners.
  const bannersH = onPhone ? PHONE_TOP : BANNERS_H * ui;
  const promptH = onPhone ? PHONE_PROMPT : PROMPT_H * ui;
  const railW = RAIL_W * ui;
  const [players, setPlayers] = useState(false);
  const togglePlayers = useCallback(() => setPlayers((v) => !v), []);
  const [costs, setCosts] = useState(false);
  const myView = view.seats[me];
  // The island between the banners and my cards (it may run under the words over it and the top of my cards);
  // the table's corners (build card and deck, dice and buttons) sit beside it.
  const inset = useMemo<Inset>(
    () => ({ left: railW + GAP, right: GAP, top: bannersH + promptH * 0.4, bottom: dockH * 0.6 }),
    [railW, bannersH, promptH, dockH],
  );
  // A phone's short screen: the rail and the build card a little smaller, so they don't meet.
  const side = onPhone ? ui * 0.85 : ui;

  const openTrade = (tab: TradeTab) => setTrading({ tab });
  // Someone's offer waiting on me, or my answer to it: at the top, under what's happening.
  const asked =
    view.incoming && !trading?.counter ? (
      <IncomingOffer state={state} view={view} onAnswer={(yes) => move({ t: 'reply', yes })} onCounter={() => setTrading({ tab: 'players', counter: true })} />
    ) : view.answered ? (
      <AnsweredOffer view={view} />
    ) : null;
  const start: Partial<Hand> = Object.fromEntries(Object.entries(picked).flatMap(([r, on]) => (on ? [[r, 1]] : [])));
  // The banners in turn order, starting with me.
  const n = view.seats.length;
  const order = useMemo(() => Array.from({ length: n }, (_, i) => view.seats[(Math.max(0, me) + i) % n]!), [view.seats, me, n]);
  // What I can build now, on my turn: the tray slides in (with a soft sound, once a turn), unless folded for this turn.
  const buildable = canBuildNow(view) || live.k === 'build';
  const [foldedOn, setFoldedOn] = useState<number | null>(null);
  const trayHeard = useRef(-1);
  useEffect(() => {
    if (!canBuildNow(view) || trayHeard.current === state.turnNo) return;
    trayHeard.current = state.turnNo;
    sound?.play('card', 0.45);
  }, [view, state.turnNo, sound]);
  const pickBuild = (what: BuildOption['what']) => {
    setCosts(false);
    if (what === 'dev') move({ t: 'buy' });
    else setMode(live.k === 'build' && live.what === what ? IDLE : { k: 'build', what });
  };

  return (
    <div className={cn('fixed inset-0 z-50 select-none overflow-hidden bg-[#140B06] font-sans', onPhone && 'isle-calm')}>
      <IsleKeyframes />
      <IslePhotos.Provider value={photos}>
      <BoardSurface api={api} onTap={tap} onPoint={point} hovering={!!hover}>
        {/*
          Drawn at the screen's own pixel density (capped at 2, or 1.5 on a built-in chip), antialiased only on a
          strong chip, and lower when frames come slowly (gpu.tsx); the camera's near and far planes sit
          just around the board's range (it's never nearer than 5 or further than ~60), which keeps depth precise
          enough that nothing flickers against what it rests on.
        */}
        <Canvas
          shadows={quality !== 'low'}
          dpr={dpr}
          gl={{ antialias: fit.antialias, powerPreference: 'high-performance' }}
          camera={{ fov: 40, near: 1, far: 90 }}
          resize={{ debounce: 0 }}
          style={{ pointerEvents: 'none' }}
        >
          <IsleBoard state={state} marks={view.marks} quality={quality} onReady={onReady} hexArt={HEX_ART} showDice={false} hover={boardHover} inset={inset} />
          <AdaptiveResolution dpr={dpr} maxDpr={fit.maxDpr} onChange={setDpr} />
          {perf ? <IslePerf onStats={setStats} /> : null}
        </Canvas>
      </BoardSurface>

      {/* Along the top: everyone, in turn order from me (on a phone, the others as a thin row of chips). */}
      {onPhone ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 px-14 pt-1.5">
          <PhoneSeats view={view} thinking={botThinking} bubbles={bubbles} onSeat={togglePlayers} onAward={setAward} />
        </div>
      ) : (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-center" style={{ paddingTop: 16 * ui }}>
          <div className="flex gap-3 px-3" style={{ zoom: ui }}>
            {order.map((x) => (
              <PlayerBanner key={x.seat} s={x} thinking={botThinking === x.seat} bubble={bubbles[x.seat]} onOpen={togglePlayers} onAward={setAward} />
            ))}
          </div>
        </div>
      )}
      {/* What's happening, over the island; anything asked of me under it. */}
      <div className="pointer-events-none absolute inset-x-0 z-10 flex flex-col items-center" style={{ top: bannersH }}>
        <div style={{ zoom: ui }}>
          <TablePrompt view={view} thinking={botThinking != null} />
        </div>
        {asked ? (
          <div className="mt-1 w-[300px]" style={{ zoom: ui }}>
            {asked}
          </div>
        ) : null}
      </div>
      {players ? (
        <div className="absolute z-20" style={{ top: bannersH / ui, left: (railW + GAP) / ui, zoom: ui }}>
          <div className="w-[228px]">
            <PlayerPanel seats={view.seats} thinking={botThinking} goal={GOAL} state={state} bubbles={bubbles} onAward={setAward} />
          </div>
        </div>
      ) : null}

      {/* Down the left: a slim rail of round buttons. */}
      {/* (zoom scales an element's own offsets too: they're given here in its unzoomed pixels.) */}
      <div className="absolute left-0 z-10" style={{ top: (onPhone ? 8 : bannersH + 16 * ui) / side, paddingLeft: onPhone ? 8 : 12, zoom: side }}>
        <SideRail
          top={top}
          muted={muted}
          music={music}
          showLog={showLog}
          onExit={onExit}
          onLog={() => setShowLog((v) => !v)}
          onTop={() => setTop(api.current?.toggleTop() === 'top')}
          onAwards={() => setAward('longest')}
          onToggleSound={onToggleSound}
          onToggleMusic={onPhone ? undefined : onToggleMusic}
          costs={costs}
          onCosts={onPhone ? () => setCosts((v) => !v) : undefined}
        />
      </div>

      {onPhone ? (
        <>
          {/* A phone, bottom left: me, by the development deck; the build costs card opens from the rail. */}
          <div className="pointer-events-none absolute bottom-0 left-0 z-10 flex items-end gap-2 pb-2 pl-2">
            {myView ? <PhoneMe s={myView} bubble={bubbles[myView.seat]} onAward={setAward} /> : null}
            <div className="mb-1 ml-1" style={{ zoom: 0.62 }}>
              <DevDeck view={view} onBuy={() => move({ t: 'buy' })} />
            </div>
          </div>
          {costs ? (
            <div className="absolute z-20" style={{ top: (PHONE_TOP + 4) / side, left: 56 / side, zoom: side }}>
              <BuildCard view={view} mode={live} onPick={pickBuild} />
            </div>
          ) : null}
        </>
      ) : (
        /* On the table, bottom left: the build costs card and the development deck. */
        <div className="pointer-events-none absolute bottom-0 left-0 z-10 flex items-end gap-5" style={{ paddingLeft: 20, paddingBottom: 18, zoom: side }}>
          <BuildCard view={view} mode={live} onPick={pickBuild} />
          <div className="mb-4">
            <DevDeck view={view} onBuy={() => move({ t: 'buy' })} />
          </div>
        </div>
      )}

      {/* Along the bottom, in the middle: my cards. */}
      <div ref={dock} className="pointer-events-none absolute bottom-0 left-1/2 z-10 -translate-x-1/2" style={{ zoom: ui }}>
        <HandStrip view={view} color={myView?.color ?? '#E8B84A'} picked={picked} onPick={(r) => setPicked((p) => ({ ...p, [r]: !p[r] }))} onOpenDev={setDevOpen} />
      </div>

      {/* Bottom right: what I can build now (on my turn), then the dice on the table beside the two big buttons. */}
      <div className="pointer-events-none absolute bottom-0 right-0 z-10 flex flex-col items-end gap-3" style={{ paddingRight: 18, paddingBottom: 16, zoom: ui }}>
        {buildable ? (
          <BuildTray view={view} mode={live} color={myView?.color ?? '#E8B84A'} folded={foldedOn === state.turnNo} onFold={(f) => setFoldedOn(f ? state.turnNo : null)} onPick={pickBuild} />
        ) : null}
        <div className="flex items-end gap-4">
          <TableDice state={state} />
          <TurnButtons view={view} trading={!!trading} onTrade={() => openTrade('players')} onRoll={() => move({ t: 'roll' })} onEnd={() => move({ t: 'end' })} />
        </div>
      </div>

      {showLog ? <Log state={state} me={me} colors={colors} onClose={() => setShowLog(false)} /> : null}

      {/* What's being asked of me, and the panels over the board. */}
      {view.discard > 0 ? <DiscardPanel hand={view.hand} owed={view.discard} onDone={(cards) => move({ t: 'discard', cards })} /> : null}
      {live.k === 'steal' ? (
        <div className="pointer-events-none absolute inset-x-0 z-20 flex justify-center" style={{ bottom: dockH + GAP }}>
          <div className="w-[300px]">
            <StealPanel view={view} from={live.from} onPick={(from) => move({ t: 'robber', h: live.h, from }) && setMode(IDLE)} onCancel={() => setMode(IDLE)} />
          </div>
        </div>
      ) : null}
      {live.k === 'plenty' || live.k === 'monopoly' ? (
        <ResourceChooser
          card={live.k}
          count={live.k === 'plenty' ? 2 : 1}
          onCancel={() => setMode(IDLE)}
          onDone={(r) => (live.k === 'plenty' ? move({ t: 'plenty', a: r[0]!, b: r[1]! }) : move({ t: 'monopoly', r: r[0]! })) && setMode(IDLE)}
        />
      ) : null}
      {trading || view.outgoing ? (
        <TradePanel
          key={trading?.counter ? 'counter' : (trading?.tab ?? 'out')}
          state={state}
          view={view}
          tab={trading?.tab ?? 'players'}
          start={start}
          counterTo={trading?.counter && view.incoming ? view.incoming : undefined}
          onMove={(a) => {
            const ok = move(a);
            if (ok && (a.t === 'offer' || a.t === 'counter')) setPicked({});
            if (ok && a.t === 'counter') setTrading(null);
            return ok;
          }}
          onClose={() => setTrading(null)}
        />
      ) : null}
      {devOpen ? (
        <DevCardDialog
          card={devOpen}
          view={view}
          onClose={() => setDevOpen(null)}
          onPlay={() => {
            setDevOpen(null);
            if (devOpen === 'knight') move({ t: 'knight' });
            else if (devOpen === 'roads') move({ t: 'roads' });
            else if (devOpen === 'plenty') setMode({ k: 'plenty' });
            else if (devOpen === 'monopoly') setMode({ k: 'monopoly' });
          }}
        />
      ) : null}
      {view.over ? <Results state={state} view={view} onNewGame={onNewGame} onExit={onExit} /> : null}
      {award ? <AwardDetail state={state} me={me} seats={view.seats} kind={award} onClose={() => setAward(null)} /> : null}
      {upright && !anyway ? <RotateNotice onAnyway={() => setAnyway(true)} /> : null}

      <FlyCards state={state} me={me} toScreen={toScreen} seats={seatNames} />
      {perf && stats ? <PerfPanel s={stats} /> : null}
      <Notifications state={state} me={me} colors={colors} right={GAP} top={bannersH + promptH} />

      {problem ? (
        <div
          key={problem.at}
          className="pointer-events-none absolute left-1/2 z-40 -translate-x-1/2 rounded-full bg-[#2A1A10]/92 px-4 py-2 text-[14px] font-medium text-[#FBEFD5] shadow-lg"
          style={{ bottom: dockH + GAP }}
        >
          <span className="inline-block animate-[isle-shake_0.3s_ease-in-out]">{problem.text}</span>
        </div>
      ) : null}
      </IslePhotos.Provider>
    </div>
  );
}

/** The window's size, kept up to date. */
function useScreen() {
  const [size, setSize] = useState(() => (typeof window === 'undefined' ? { w: 1500, h: 900 } : { w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return size;
}

// ---- The board's surface: taps, hover, drags, wheel and pinch -------------------------------

function BoardSurface({
  api,
  onTap,
  onPoint,
  hovering,
  children,
}: {
  api: React.RefObject<IsleBoardApi | null>;
  onTap: (x: number, y: number) => void;
  onPoint: (x: number, y: number) => void;
  hovering: boolean;
  children: ReactNode;
}) {
  const pointers = useRef(new Map<number, { x: number; y: number; sx: number; sy: number; t: number }>());
  const pinch = useRef<number | null>(null);
  const el = useRef<HTMLDivElement>(null);
  const ndc = (x: number, y: number) => {
    const r = el.current!.getBoundingClientRect();
    return [((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1] as const;
  };
  return (
    <div
      ref={el}
      className="absolute inset-0 touch-none"
      style={{ cursor: hovering ? 'pointer' : 'grab' }}
      onWheel={(e) => api.current?.zoomBy(e.deltaY > 0 ? 1.08 : 0.92)}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: Date.now() });
        pinch.current = null;
      }}
      onPointerMove={(e) => {
        const p = pointers.current.get(e.pointerId);
        if (!p) {
          // Just passing over: light up the spot under a mouse.
          if (e.pointerType === 'mouse') onPoint(...ndc(e.clientX, e.clientY));
          return;
        }
        const h = el.current!.clientHeight;
        if (pointers.current.size === 2) {
          p.x = e.clientX;
          p.y = e.clientY;
          const [a, b] = [...pointers.current.values()];
          const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
          if (pinch.current) api.current?.zoomBy(pinch.current / d);
          pinch.current = d;
          // Both fingers sliding up or down tilt towards the top view or back (half each, as each finger reports).
          api.current?.tiltBy(-(e.movementY || 0) / h / 2);
          return;
        }
        api.current?.panBy((e.clientX - p.x) / h, (e.clientY - p.y) / h);
        p.x = e.clientX;
        p.y = e.clientY;
      }}
      onPointerUp={(e) => {
        const p = pointers.current.get(e.pointerId);
        pointers.current.delete(e.pointerId);
        if (!p || pinch.current) return;
        if (Math.hypot(e.clientX - p.sx, e.clientY - p.sy) < 8 && Date.now() - p.t < 600) onTap(...ndc(e.clientX, e.clientY));
      }}
      onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
    >
      {children}
    </div>
  );
}

/** The ?perf=1 panel. */
function PerfPanel({ s }: { s: IsleStats }) {
  const tone = s.fps >= 58 ? 'text-[#9BE38A]' : s.fps >= 40 ? 'text-[#F6CF62]' : 'text-[#FF8A70]';
  return (
    <div className="pointer-events-none absolute bottom-2 left-2 z-50 rounded-[8px] bg-black/75 px-2.5 py-1.5 font-mono text-[11px] leading-[1.45] text-white">
      <div className={tone}>
        {s.fps} fps · {s.avgMs.toFixed(1)} ms avg · {s.worstMs.toFixed(1)} ms worst
      </div>
      <div>
        {s.calls} draws · {(s.triangles / 1000).toFixed(0)}k tris · {s.geometries} geo · {s.textures} tex ({s.textureMB.toFixed(1)} MB)
      </div>
      <div>
        {s.width}×{s.height} @ {s.dpr.toFixed(2)}x
      </div>
      <div className="max-w-[340px] truncate opacity-70">{s.renderer}</div>
    </div>
  );
}
