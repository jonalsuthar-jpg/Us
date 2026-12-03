import { Canvas, events as touchEvents } from '@react-three/fiber/native';
import type { Quality } from '@us/shared/house';
import {
  DEV_INFO,
  IDLE,
  BANNER_MS,
  canBuildNow,
  sameSeat,
  cuesFor,
  notesFor,
  IsleBoard,
  IslePerf,
  logLines,
  pickMark,
  RES_INFO,
  RESOURCES,
  settleMode,
  TOPOLOGY,
  tableView,
  tapBoard,
  useDiceFaces,
  type AwardKind,
  type Dev,
  type Flight,
  type Hand,
  type Inset,
  type IsleAction,
  type IsleBoardApi,
  type IsleNote,
  type IsleSound,
  type IsleState,
  type IsleStats,
  type Mode,
  type PortKind,
  type Res,
  type SeatView,
  type TableView,
} from '@us/shared/isle';
import * as Haptics from 'expo-haptics';
import {
  ArrowLeftRight,
  Bot,
  Castle,
  Check,
  ChevronLeft,
  Crown,
  Dice5,
  Hammer,
  Hourglass,
  House,
  Landmark,
  Layers,
  Map as MapIcon,
  Medal,
  Rotate3d,
  Minus,
  Music,
  Plus,
  Route,
  ScrollText,
  Shield,
  Sparkles,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react-native';
import { Component, createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Image, PixelRatio, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeInDown, FadeInRight, FadeOut, FadeOutRight, SlideInDown, SlideOutDown, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { HEX_ART, useIsleArt } from '@/lib/isle-art';
import { Confetti } from '../games/confetti';
import { GradientView } from '../plan/art';
import { Text } from '../ui/text';
import { FlyStage, useAnchor, useBump, usePending } from './fly-cards';
import { AwardDetail, HeldAwards, IslePhotos, Portrait, ReplyBubble, useBubbles, type Shown } from './portrait';

/**
 * Isle's table on a phone, sideways: the board, the four seats down the
 * right, the build bar on the left, my five kinds of card along the bottom
 * with my development cards apart from them and the trade, dice and end-turn
 * buttons, and panels over the board for trading (with the players, with
 * counter-offers, or the bank), a development card up close, a 7, robbing
 * and the end of the game. Short notes say what just happened, and a banner
 * whose turn it is. Drag to look around, pinch to zoom, tap a glowing spot
 * to build there.
 *
 * It only draws a game state and hands moves to onMove (see isle-view.tsx).
 */

export interface IsleTableProps {
  state: IsleState;
  me: number;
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

const NO_PHOTOS: Record<string, string | null> = {};
/** The banners along the top, the words under them, and the rail down the left. */
const BANNER_H = 62;
/** A phone's thin row of chips instead of the banners (its short side is under 500). */
const CHIP_H = 42;
const PROMPT_H = 26;
const RAIL_W = 46;

const INK = '#3B2A1E';
const CREAM = '#FBEFD5';
const GOLD = '#E8B84A';
const WOOD_FROM = '#6B4527';
const WOOD_TO = '#3F2615';
const DPR: Record<Quality, number> = { low: 1, medium: 1.5, high: 2 };

/** Taps reach the board through our gestures, not R3F's raycasting. */
const noEvents: typeof touchEvents = (store) => ({ ...touchEvents(store), enabled: false });
const tick = () => void Haptics.selectionAsync().catch(() => {});

export function IsleTable({
  state,
  me,
  onMove,
  botThinking = null,
  quality = 'medium',
  onNewGame,
  onExit,
  sound = null,
  muted = false,
  music = true,
  onToggleSound,
  onToggleMusic,
  photos = NO_PHOTOS,
}: IsleTableProps) {
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<Mode>(IDLE);
  const live = settleMode(state, me, mode);
  const view = useMemo(() => tableView(state, me, live), [state, me, live]);
  const [problem, setProblem] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [top, setTop] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [broken, setBroken] = useState<Error | null>(null);
  const [trading, setTrading] = useState<{ tab: 'players' | 'bank'; counter?: boolean } | null>(null);
  const [devOpen, setDevOpen] = useState<Dev | null>(null);
  const [award, setAward] = useState<AwardKind | null>(null);
  const [building, setBuilding] = useState(false);
  const [handH, setHandH] = useState(110);
  const bubbles = useBubbles(state);
  // A long press on the log button: the frame rate, draw calls and what's on the GPU, for chasing slowness on a phone.
  const [perf, setPerf] = useState(false);
  const [stats, setStats] = useState<IsleStats | null>(null);
  const api = useRef<IsleBoardApi | null>(null);
  const art = useIsleArt();
  // Panels that no longer fit the game close: a counter to an offer that's gone, a trade once the turn moves on.
  useEffect(() => {
    if (trading?.counter && !view.incoming) setTrading(null);
    else if (trading && !trading.counter && !view.canTrade && !view.outgoing) setTrading(null);
  }, [trading, view.incoming, view.canTrade, view.outgoing]);

  useEffect(() => {
    if (live !== mode) setMode(live);
  }, [live, mode]);
  useEffect(() => {
    if (!problem) return;
    const t = setTimeout(() => setProblem(null), 2600);
    return () => clearTimeout(t);
  }, [problem]);
  // A nudge when it becomes my turn (or something's asked of me).
  const asked = !!(view.canRoll || view.discard || view.incoming || (state.phase === 'setup' && view.marks));
  useEffect(() => {
    if (asked) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  }, [asked]);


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
      tick();
      sound?.play('click', 0.3);
      // A bug in a move must not close the app (taps run outside any error boundary).
      let why: string | null;
      try {
        why = onMove(a);
      } catch (e) {
        console.warn('[isle] move failed', e);
        why = 'That didn’t work. Try again';
      }
      if (why) setProblem(why);
      return !why;
    },
    [onMove, sound],
  );
  const onReady = useCallback((a: IsleBoardApi) => {
    api.current = a;
  }, []);

  const gestures = useMemo(() => {
    const pan = Gesture.Pan()
      .minDistance(6)
      .maxPointers(1)
      .runOnJS(true)
      .onChange((e) => api.current?.panBy(e.changeX / Math.max(1, size.h), e.changeY / Math.max(1, size.h)));
    let last = 1;
    const pinch = Gesture.Pinch()
      .runOnJS(true)
      .onStart(() => (last = 1))
      .onChange((e) => {
        api.current?.zoomBy(last / e.scale);
        last = e.scale;
      });
    // Two thumbs up the screen tilt towards the top view; down, back to the usual one.
    const tilt = Gesture.Pan()
      .minPointers(2)
      .maxPointers(2)
      .runOnJS(true)
      .onChange((e) => api.current?.tiltBy(-e.changeY / Math.max(1, size.h)));
    const tap = Gesture.Tap()
      .maxDistance(10)
      .runOnJS(true)
      .onEnd((e, ok) => {
        if (!ok || !size.w) return;
        const at = api.current?.pick((e.x / size.w) * 2 - 1, -(e.y / size.h) * 2 + 1);
        if (!at || !view.marks) return;
        const r = tapBoard(state, me, live, pickMark(view.marks, at.x, at.y));
        if (r.action) move(r.action);
        if (r.mode) setMode(r.mode);
      });
    return Gesture.Race(tap, Gesture.Simultaneous(pan, pinch, tilt));
  }, [size, view.marks, state, me, live, move]);

  // A spot on the board, in this screen's pixels (the canvas fills it), for cards flying off the lands.
  const toScreen = useCallback(
    (x: number, y: number) => {
      const n = api.current?.toScreen(x, y);
      if (!n || !size.w) return null;
      return { x: ((n.x + 1) / 2) * size.w, y: ((1 - n.y) / 2) * size.h };
    },
    [size],
  );
  const seatNames = useMemo(() => view.seats.map((x) => ({ name: x.name, color: x.color })), [view.seats]);
  // The game won: the camera glides to the winner's best piece while the confetti falls.
  const over = view.over;
  useEffect(() => {
    if (!over || state.winner == null) return;
    const towns = state.towns.flatMap((t, v) => (t?.p === state.winner ? [{ v, city: t.city }] : []));
    const best = towns.find((t) => t.city) ?? towns[0];
    if (best) api.current?.focus(TOPOLOGY.verts[best.v]!.x, TOPOLOGY.verts[best.v]!.y);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over]);

  const scale = Math.min(1, DPR[quality] / PixelRatio.get());
  // A phone held sideways: the others as chips along the top, me bottom left, the costs card behind a button.
  const { width: sw, height: sh } = useWindowDimensions();
  const phone = Math.min(sw, sh) < 500;
  const topH = phone ? CHIP_H : BANNER_H;
  const [costs, setCosts] = useState(false);
  const pad = { l: Math.max(insets.left, 12), r: Math.max(insets.right, 12), t: Math.max(insets.top, 8), b: Math.max(insets.bottom, 8) };
  // In the canvas's own pixels (it's drawn smaller and scaled up).
  const inset = useMemo<Inset>(
    () => ({ left: (pad.l + RAIL_W) * scale, right: pad.r * scale, top: (pad.t + topH + PROMPT_H * 0.4) * scale, bottom: (pad.b + handH * 0.6) * scale }),
    [pad.l, pad.r, pad.t, pad.b, handH, scale, topH],
  );
  const myView = view.seats[me];
  const below = pad.t + topH + PROMPT_H;
  // The banners in turn order, starting with me (on a phone, the chips: the others, from the next to play).
  const order = useMemo(() => Array.from({ length: view.seats.length }, (_, i) => view.seats[(Math.max(0, me) + i) % view.seats.length]!), [view.seats, me]);
  // What I can build now, on my turn: the tray slides in (with a nudge, once a turn), unless folded for this turn.
  const buildable = canBuildNow(view) || live.k === 'build';
  const [foldedOn, setFoldedOn] = useState<number | null>(null);
  const trayFelt = useRef(-1);
  useEffect(() => {
    if (!canBuildNow(view) || trayFelt.current === state.turnNo) return;
    trayFelt.current = state.turnNo;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    sound?.play('card', 0.45);
  }, [view, state.turnNo, sound]);
  const pickBuild = (what: 'road' | 'settle' | 'city' | 'dev') => {
    const b = view.build.find((x) => x.what === what)!;
    if (!b.ok) return setProblem(b.why ?? 'Not now');
    setCosts(false);
    if (what === 'dev') move({ t: 'buy' });
    else {
      tick();
      setMode(live.k === 'build' && live.what === what ? IDLE : { k: 'build', what });
    }
  };

  return (
    <IslePhotos.Provider value={photos}>
    <CardArt.Provider value={art?.cards ?? NO_ART}>
      <View className="flex-1 bg-[#140B06]" onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        {size.w > 0 && !broken ? (
          <GestureDetector gesture={gestures}>
            <View className="flex-1 overflow-hidden" collapsable={false}>
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  width: size.w * scale,
                  height: size.h * scale,
                  left: (size.w * (1 - scale)) / 2,
                  top: (size.h * (1 - scale)) / 2,
                  transform: [{ scale: 1 / scale }],
                }}
              >
                <Catch onError={setBroken}>
                  {/*
                    The near plane well out from the camera (it never comes closer than 5): phones often have a
                    16-bit depth buffer, and a near plane of 0.1 left it too coarse to tell a tile's picture from
                    the tile, which flickered through in blocks.
                  */}
                  <Canvas shadows={quality !== 'low'} camera={{ fov: 45, near: 1, far: 90 }} events={noEvents}>
                    <IsleBoard state={state} marks={view.marks} quality={quality} onReady={onReady} hexArt={HEX_ART} showDice={false} inset={inset} />
                    {perf ? <IslePerf onStats={setStats} /> : null}
                  </Canvas>
                </Catch>
              </View>
            </View>
          </GestureDetector>
        ) : null}
        {broken ? <Problem error={broken} onExit={onExit} /> : null}

        <FlyStage state={state} me={me} toScreen={toScreen} seats={seatNames} renderCard={flyingFace}>
          {/* Along the top: everyone, in turn order from me (on a phone, the others as a thin row of chips). */}
          {phone ? (
            <View pointerEvents="box-none" style={{ position: 'absolute', top: pad.t, left: pad.l + RAIL_W, right: pad.r + RAIL_W, height: CHIP_H }} className="flex-row items-center justify-center gap-1.5">
              {order.slice(1).map((x) => (
                <SeatChip key={x.seat} s={x} thinking={botThinking === x.seat} bubble={bubbles[x.seat]} onAward={setAward} />
              ))}
            </View>
          ) : (
            <View pointerEvents="box-none" style={{ position: 'absolute', top: pad.t, left: pad.l, right: pad.r, height: BANNER_H }} className="flex-row justify-center gap-2">
              {order.map((x) => (
                <Banner key={x.seat} s={x} thinking={botThinking === x.seat} bubble={bubbles[x.seat]} onAward={setAward} />
              ))}
            </View>
          )}
          {/* What's happening, over the island. */}
          <View pointerEvents="none" style={{ position: 'absolute', top: pad.t + topH, left: 0, right: 0 }} className="items-center">
            <TablePrompt view={view} thinking={botThinking != null} />
          </View>
          {/* Down the left: a slim rail of round buttons. */}
          <View pointerEvents="box-none" style={{ position: 'absolute', top: phone ? pad.t : below, left: pad.l }} className="gap-1.5">
            {onExit ? (
              <RoundButton label="Leave the table" onPress={onExit}>
                <ChevronLeft size={20} color={CREAM} />
              </RoundButton>
            ) : null}
            <RoundButton label="Game log" onPress={() => setShowLog((v) => !v)} onLongPress={() => (tick(), setPerf((v) => !v), setStats(null))} active={showLog}>
              <ScrollText size={18} color={CREAM} />
            </RoundButton>
            {phone ? (
              <BankSpot>
                <RoundButton label="Build costs" onPress={() => (tick(), setCosts((v) => !v))} active={costs}>
                  <Hammer size={18} color={CREAM} />
                </RoundButton>
              </BankSpot>
            ) : null}
            <RoundButton label="Bonus cards" onPress={() => (tick(), setAward('longest'))}>
              <Medal size={18} color={CREAM} />
            </RoundButton>
            <RoundButton label={top ? 'Tilted view' : 'Top view'} onPress={() => setTop(api.current?.toggleTop() === 'top')} active={top}>
              {top ? <Rotate3d size={18} color={CREAM} /> : <MapIcon size={18} color={CREAM} />}
            </RoundButton>
            {onToggleSound ? (
              <RoundButton label={muted ? 'Sound on' : 'Sound off'} onPress={onToggleSound}>
                {muted ? <VolumeX size={18} color={CREAM} /> : <Volume2 size={18} color={CREAM} />}
              </RoundButton>
            ) : null}
          </View>

          {showLog ? <Log state={state} me={me} top={pad.t + 48} left={pad.l} onClose={() => setShowLog(false)} /> : null}

          {phone ? (
            <>
              {/* A phone, bottom left: me, by the development deck; the build costs card opens from the rail. */}
              <View pointerEvents="box-none" style={{ position: 'absolute', bottom: pad.b, left: pad.l }} className="flex-row items-end gap-3">
                {myView ? <MeCorner s={myView} bubble={bubbles[me]} onAward={setAward} /> : null}
                <View style={{ transform: [{ scale: 0.8 }] }}>
                  <DevDeck view={view} onBuy={() => pickBuild('dev')} />
                </View>
              </View>
              {costs ? (
                <Animated.View entering={FadeIn.duration(140)} exiting={FadeOut.duration(100)} style={{ position: 'absolute', top: pad.t + 4, left: pad.l + RAIL_W }}>
                  <BuildCard view={view} mode={live} onPick={pickBuild} anchor="bank-card" />
                </Animated.View>
              ) : null}
            </>
          ) : (
            /* On the table, bottom left: the build costs card and the development deck. */
            <View pointerEvents="box-none" style={{ position: 'absolute', bottom: pad.b, left: pad.l }} className="flex-row items-end gap-3">
              <BuildCard view={view} mode={live} onPick={pickBuild} />
              <View className="mb-3">
                <DevDeck view={view} onBuy={() => pickBuild('dev')} />
              </View>
            </View>
          )}
          {/* Along the bottom, in the middle: my cards. */}
          <View pointerEvents="box-none" style={{ position: 'absolute', bottom: 0, left: 0, right: 0 }} className="items-center">
            <View onLayout={(e) => setHandH(e.nativeEvent.layout.height)}>
              <HandRow view={view} color={myView?.color ?? GOLD} onOpen={(card) => (tick(), setDevOpen(card))} />
            </View>
          </View>
          {/* Bottom right: the dice on the table, and the two big buttons. */}
          <View pointerEvents="box-none" style={{ position: 'absolute', bottom: pad.b, right: pad.r }} className="items-end gap-2">
            {/* What I can build now, on my turn. */}
            {buildable ? (
              <BuildTray view={view} mode={live} color={myView?.color ?? GOLD} folded={foldedOn === state.turnNo} onFold={(f) => (tick(), setFoldedOn(f ? state.turnNo : null))} onPick={pickBuild} />
            ) : null}
            <View className="flex-row items-end gap-3">
              <TableDice state={state} />
            <View className="flex-row gap-2">
              <BigButton label="Trade" onPress={() => (tick(), setTrading((t) => (t ? null : { tab: 'players' })))} disabled={!view.canTrade} active={!!trading}>
                <ArrowLeftRight size={22} color={CREAM} />
              </BigButton>
              {view.canRoll ? (
                <BigButton label="Roll" onPress={() => move({ t: 'roll' })} tone="gold">
                  <Dice5 size={26} color={INK} />
                </BigButton>
              ) : (
                <BigButton label="End turn" onPress={() => move({ t: 'end' })} disabled={!view.canEnd} tone={view.canEnd ? 'green' : 'wood'}>
                  <Hourglass size={22} color={view.canEnd ? '#fff' : CREAM} />
                </BigButton>
              )}
            </View>
            </View>
          </View>

          {view.discard > 0 ? <DiscardPanel hand={view.hand} owed={view.discard} onDone={(cards) => move({ t: 'discard', cards })} /> : null}
          {live.k === 'steal' ? (
            <StealPanel view={view} from={live.from} onPick={(from) => move({ t: 'robber', h: live.h, from }) && setMode(IDLE)} onCancel={() => setMode(IDLE)} />
          ) : null}
          {live.k === 'plenty' ? (
            <PickPanel
              title={DEV_INFO.plenty.label}
              text="Choose two cards from the bank: the same kind twice, or two kinds."
              count={2}
              onCancel={() => setMode(IDLE)}
              onDone={([a, b]) => move({ t: 'plenty', a: a!, b: b! }) && setMode(IDLE)}
            />
          ) : null}
          {live.k === 'monopoly' ? (
            <PickPanel
              title={DEV_INFO.monopoly.label}
              text="Name a card. Everyone gives you all of theirs."
              count={1}
              onCancel={() => setMode(IDLE)}
              onDone={([r]) => move({ t: 'monopoly', r: r! }) && setMode(IDLE)}
            />
          ) : null}
          {trading || view.outgoing ? (
            <TradePanel
              key={trading?.counter ? 'counter' : (trading?.tab ?? 'out')}
              state={state}
              view={view}
              tab={trading?.tab ?? 'players'}
              counterTo={trading?.counter && view.incoming ? view.incoming : undefined}
              onMove={(a) => {
                const ok = move(a);
                if (ok && a.t === 'counter') setTrading(null);
                return ok;
              }}
              onClose={() => setTrading(null)}
            />
          ) : null}
          {view.incoming && !trading?.counter ? (
            <Incoming state={state} view={view} top={below} onAnswer={(yes) => move({ t: 'reply', yes })} onCounter={() => (tick(), setTrading({ tab: 'players', counter: true }))} />
          ) : null}
          {devOpen ? (
            <DevSheet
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

          {perf && stats ? (
            <View pointerEvents="none" style={{ position: 'absolute', top: pad.t + 48, left: pad.l, backgroundColor: 'rgba(0,0,0,0.75)', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5 }}>
              <Text className="font-mono text-[10px]" style={{ color: stats.fps >= 55 ? '#9BE38A' : stats.fps >= 35 ? '#F6CF62' : '#FF8A70' }}>
                {stats.fps} fps · {stats.avgMs.toFixed(1)} ms avg · {stats.worstMs.toFixed(1)} ms worst
              </Text>
              <Text className="font-mono text-[10px] text-white">
                {stats.calls} draws · {(stats.triangles / 1000).toFixed(0)}k tris · {stats.textures} tex ({stats.textureMB.toFixed(1)} MB)
              </Text>
              <Text className="font-mono text-[10px] text-white">
                {stats.width}×{stats.height} @ {stats.dpr.toFixed(2)}x (screen {PixelRatio.get()}x) · {quality}
              </Text>
              <Text className="font-mono text-[10px] text-white/70" numberOfLines={1}>
                {stats.renderer}
              </Text>
            </View>
          ) : null}
          <Notes state={state} me={me} top={below} right={pad.r} colors={view.seats.map((x) => x.color)} />

          {problem ? (
            <Animated.View entering={FadeIn} exiting={FadeOut} pointerEvents="none" style={{ position: 'absolute', top: below, alignSelf: 'center' }} className="rounded-full bg-[#2A1A10]/90 px-4 py-2">
              <Text className="font-sans-bold text-[13px]" style={{ color: CREAM }}>
                {problem}
              </Text>
            </Animated.View>
          ) : null}
        </FlyStage>
      </View>
    </CardArt.Provider>
    </IslePhotos.Provider>
  );
}

// ---- Small pieces --------------------------------------------------------------------

/** The card pictures (lib/isle-art.ts), once they're on the phone; cards show their colour until then. */
const NO_ART: Record<string, string> = {};
const CardArt = createContext<Record<string, string>>(NO_ART);

/** Dark wood with a gold hairline just inside its edge. */
function Wood({ children, radius = 16, className, style }: { children: ReactNode; radius?: number; className?: string; style?: object }) {
  return (
    <View style={[{ borderRadius: radius, borderWidth: 1, borderColor: '#2A180B', overflow: 'hidden' }, style]}>
      <GradientView from={WOOD_FROM} to={WOOD_TO} radius={radius} className={className}>
        <View pointerEvents="none" style={{ position: 'absolute', left: 1, right: 1, top: 1, bottom: 1, borderRadius: radius - 1, borderWidth: 1, borderColor: 'rgba(232,184,74,0.35)' }} />
        {children}
      </GradientView>
    </View>
  );
}

export function ResIcon({ r, size = 20, color = '#fff' }: { r: Res; size?: number; color?: string }) {
  return (
    <Svg viewBox="0 0 24 24" width={size} height={size}>
      <Path d={RES_INFO[r].icon} fill={color} />
    </Svg>
  );
}

function RoundButton({ label, onPress, onLongPress, children, active }: { label: string; onPress: () => void; onLongPress?: () => void; children: ReactNode; active?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} onLongPress={onLongPress} style={({ pressed }) => [pressed && { transform: [{ scale: 0.94 }] }]}>
      <Wood radius={20} className="h-10 w-10 items-center justify-center" style={active ? { borderColor: GOLD, borderWidth: 2 } : undefined}>
        {children}
      </Wood>
    </Pressable>
  );
}

/** A gold coin with a count, pinned to a card's corner. */
function Coin({ n, small, big }: { n: number; small?: boolean; big?: boolean }) {
  const d = big ? 26 : small ? 18 : 22;
  return (
    <View style={{ position: 'absolute', right: -6, top: -6, minWidth: d, height: d, borderRadius: d / 2, borderWidth: 2, borderColor: '#FFF3CF', overflow: 'hidden' }}>
      <GradientView from="#FCE39A" to="#B57E1E" radius={d / 2} className="flex-1 items-center justify-center px-1">
        <Text className="font-sans-bold" style={{ color: INK, fontSize: big ? 14 : small ? 10 : 12 }}>
          {n}
        </Text>
      </GradientView>
    </View>
  );
}

/** Card sizes, 2:3 as painted. */
const CARD_SIZE = { small: [40, 60], md: [50, 75], lg: [180, 270] } as const;

/** The trade panel's cards: as big as five fit across half the screen, up to 62 wide. */
function useTradeCard(): [number, number] {
  const { width } = useWindowDimensions();
  const w = Math.round(Math.max(44, Math.min(62, ((width - 48) / 2 - 70) / 5)));
  return [w, Math.round(w * 1.5)];
}

/** A card's back, for cards whose face I don't get to see. */
function CardBack({ w, h }: { w: number; h: number }) {
  return (
    <View style={{ width: w, height: h, borderRadius: Math.max(5, w * 0.1), borderWidth: 2, borderColor: '#C99A42', overflow: 'hidden' }}>
      <GradientView from="#7A4C2A" to="#3A2312" radius={Math.max(4, w * 0.1)} className="flex-1 items-center justify-center">
        <View style={{ width: w * 0.42, height: w * 0.42, borderRadius: w, borderWidth: 1.5, borderColor: 'rgba(232,184,74,0.7)' }} />
      </GradientView>
    </View>
  );
}

/** A flying card's face (see fly-cards.tsx). */
function flyingFace(card: Flight['card'], w: number, h: number) {
  if (!card) return <CardBack w={w} h={h} />;
  if ('res' in card) return <ArtCard art={`card_${card.res}`} fallback={RES_INFO[card.res].color} label={RES_INFO[card.res].label} dims={[w, h]} />;
  return <ArtCard art={`dev_${card.dev}`} fallback="#6C4BA8" label={DEV_INFO[card.dev].label} dims={[w, h]} />;
}

/**
 * A card: the whole painted card (frame and banner are part of the
 * picture), never stretched or cropped, with its count on a gold coin.
 * Until the picture is on the phone it shows its colour with its name.
 */
function ArtCard({
  art,
  fallback,
  label,
  n,
  dim,
  small,
  size,
  dims,
  onPress,
  picked,
  glow,
  disabled,
  a11y,
}: {
  art: string;
  fallback: string;
  label: string;
  band?: string;
  n?: number;
  dim?: boolean;
  small?: boolean;
  size?: keyof typeof CARD_SIZE;
  /** An exact size instead (2:3). */
  dims?: [number, number];
  onPress?: () => void;
  picked?: boolean;
  glow?: boolean;
  disabled?: boolean;
  a11y?: string;
}) {
  const pictures = useContext(CardArt);
  const uri = pictures[art];
  const [w, h] = dims ?? CARD_SIZE[size ?? (small ? 'small' : 'md')];
  const r = Math.max(5, w * 0.1);
  const card = (
    <View
      style={{
        width: w,
        height: h,
        opacity: dim ? 0.4 : 1,
        transform: [{ translateY: picked ? -6 : 0 }],
        borderRadius: r,
        borderWidth: glow || picked ? 2 : 0,
        borderColor: GOLD,
        shadowColor: '#000',
        shadowOpacity: 0.45,
        shadowRadius: 4,
        shadowOffset: { width: 0, height: 3 },
        elevation: 4,
      }}
    >
      {uri ? (
        <Image source={{ uri }} style={{ width: '100%', height: '100%', borderRadius: r }} resizeMode="contain" />
      ) : (
        <View style={{ flex: 1, borderRadius: r, backgroundColor: fallback }} className="items-center justify-end pb-1">
          <Text className="font-display-italic text-white" style={{ fontSize: 9 }} numberOfLines={1}>
            {label}
          </Text>
        </View>
      )}
      {n != null && n > 0 ? <Coin n={n} small={small} big={w >= 56} /> : null}
    </View>
  );
  if (!onPress) return card;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={a11y ?? label} onPress={onPress} disabled={disabled} style={({ pressed }) => [pressed && { transform: [{ scale: 0.94 }] }]}>
      {card}
    </Pressable>
  );
}

function ResCard({ r, n, dim, small, dims, onPress, picked }: { r: Res; n?: number; dim?: boolean; small?: boolean; dims?: [number, number]; onPress?: () => void; picked?: boolean }) {
  const info = RES_INFO[r];
  return <ArtCard art={`card_${r}`} fallback={info.color} label={info.label} n={n} dim={dim} small={small} dims={dims} onPress={onPress} picked={picked} a11y={info.label} />;
}

/** The dock shows the cards in this order. */
const HAND_ORDER: Res[] = ['brick', 'wood', 'wool', 'grain', 'ore'];

/** What something costs: a little picture of each card it takes; the ones I'm short of faded with a red edge. */
function Cost({ cost, missing, size = 11 }: { cost: Partial<Hand>; missing?: Partial<Hand>; size?: number }) {
  const pictures = useContext(CardArt);
  return (
    <View className="flex-row gap-[2px]">
      {RESOURCES.flatMap((r) => {
        const need = cost[r] ?? 0;
        const short = missing?.[r] ?? 0;
        return Array.from({ length: need }, (_, i) => {
          const uri = pictures[`card_${r}`];
          const lacking = i >= need - short;
          return (
            <View
              key={`${r}${i}`}
              style={{
                width: size + 2,
                height: (size + 2) * 1.5,
                borderRadius: 2,
                overflow: 'hidden',
                backgroundColor: RES_INFO[r].color,
                borderWidth: lacking ? 1.5 : 0.5,
                borderColor: lacking ? '#E2553B' : '#F1DDAE',
                opacity: lacking ? 0.5 : 1,
              }}
            >
              {uri ? <Image source={{ uri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" /> : null}
            </View>
          );
        });
      })}
    </View>
  );
}

function Dots({ color = CREAM }: { color?: string }) {
  return (
    <View className="ml-1 flex-row gap-0.5">
      {[0, 1, 2].map((i) => (
        <Animated.View key={i} entering={FadeIn.delay(i * 150)} style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: color }} />
      ))}
    </View>
  );
}

function Prompt({ view, thinking }: { view: TableView; thinking: string | null }) {
  const mine = !!(view.marks || view.canRoll || view.canEnd || view.discard > 0 || view.incoming);
  return (
    <View pointerEvents="none" className="mt-1" style={{ borderRadius: 9, borderWidth: 1.5, borderColor: mine ? '#8A6420' : '#2A180B', overflow: 'hidden' }}>
      <GradientView from={mine ? '#FCE6A2' : '#4A2E18'} to={mine ? '#E3B24A' : '#2E1C0E'} radius={8} className="flex-row items-center gap-1.5 px-4 py-1.5">
        {thinking ? <Bot size={14} color={mine ? INK : CREAM} /> : null}
        <Text className="font-sans-bold text-[13px]" style={{ color: mine ? INK : CREAM }}>
          {view.prompt}
        </Text>
        {thinking ? <Dots color={mine ? INK : CREAM} /> : null}
      </GradientView>
    </View>
  );
}

// ---- Seats -----------------------------------------------------------------------------

/**
 * One player along the top: a framed portrait in their colour with their
 * points on a rosette and their cards (resources, development) as two small
 * cards on its corner; their name on a ribbon of their colour; under it their
 * longest road and knights and any bonus card they hold; a gold arrow over
 * whose turn it is.
 */
const Banner = memo(BannerView, (a, b) => sameSeat(a.s, b.s) && a.thinking === b.thinking && a.bubble === b.bubble && a.onAward === b.onAward);

function BannerView({ s, thinking, bubble, onAward }: { s: SeatView; thinking: boolean; bubble?: Shown; onAward: (k: AwardKind) => void }) {
  const at = useAnchor(`seat-${s.seat}`);
  const bump = useBump(`seat-${s.seat}`);
  const ink = s.color === '#EFE8D8' ? INK : '#fff';
  return (
    <Animated.View ref={at} collapsable={false} style={[{ flexShrink: 1, width: 196, flexDirection: 'row', alignItems: 'flex-start', paddingTop: 6 }, bump]}>
      {s.turn ? (
        <View style={{ position: 'absolute', top: -3, left: 17, width: 0, height: 0, borderLeftWidth: 7, borderRightWidth: 7, borderTopWidth: 8, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: '#F6CF62', zIndex: 3 }} />
      ) : null}
      <View style={{ zIndex: 2 }}>
        <Portrait s={s} size={38} glow={s.turn} shape="square" />
        {/* Points on a rosette. */}
        <View style={{ position: 'absolute', left: -7, top: -7, width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: '#FFF3CF', overflow: 'hidden' }}>
          <GradientView from="#FCE39A" to="#9A6E22" radius={11} className="flex-1 items-center justify-center">
            <Text className="font-sans-bold text-[12px]" style={{ color: INK }}>
              {s.points}
            </Text>
          </GradientView>
        </View>
        {/* Their cards: resources and development. */}
        <View style={{ position: 'absolute', left: 1, bottom: -8 }} className="flex-row gap-[3px]">
          <CountCard n={s.cards} tone="res" hot={s.cards > 7} />
          <CountCard n={s.dev} tone="dev" />
        </View>
        <ReplyBubble b={bubble} />
      </View>
      <View style={{ flex: 1, marginLeft: -2, marginTop: 3 }}>
        <View style={{ height: 19, backgroundColor: s.color, borderTopRightRadius: 3, paddingLeft: 8, paddingRight: 6 }} className="flex-row items-center">
          <Text className="flex-shrink font-sans-bold text-[11.5px]" style={{ color: ink }} numberOfLines={1}>
            {s.name}
          </Text>
          {thinking ? <Dots color={ink} /> : null}
          {s.bot || s.away ? <Bot size={11} color={ink} style={{ marginLeft: 'auto' }} /> : null}
        </View>
        <Wood radius={0} className="h-[20px] flex-row items-center gap-2 pl-2 pr-1" style={{ borderBottomLeftRadius: 8, borderBottomRightRadius: 8, marginRight: 8 }}>
          <Mini icon={<Route size={10} color={s.longest ? GOLD : CREAM} />} n={s.road} gold={s.longest} />
          <Mini icon={<Shield size={10} color={s.army ? GOLD : CREAM} />} n={s.knights} gold={s.army} />
          <View style={{ marginLeft: 'auto', width: 22, height: 16 }}>
            <HeldAwards s={s} w={11} onOpen={onAward} />
          </View>
        </Wood>
      </View>
    </Animated.View>
  );
}

/** One of the others on a phone, as a chip along the top: portrait, name, cards, points and the bonuses they hold. */
const SeatChip = memo(SeatChipView, (a, b) => sameSeat(a.s, b.s) && a.thinking === b.thinking && a.bubble === b.bubble && a.onAward === b.onAward);

function SeatChipView({ s, thinking, bubble, onAward }: { s: SeatView; thinking: boolean; bubble?: Shown; onAward: (k: AwardKind) => void }) {
  const at = useAnchor(`seat-${s.seat}`);
  const bump = useBump(`seat-${s.seat}`);
  return (
    <Animated.View ref={at} collapsable={false} style={[{ flexShrink: 1, maxWidth: 176 }, bump]}>
      <Wood radius={12} className="flex-row items-center gap-1.5 py-1 pl-1 pr-1.5" style={s.turn ? { borderColor: GOLD, borderWidth: 2 } : undefined}>
        <View>
          <Portrait s={s} size={26} glow={s.turn} />
          <ReplyBubble b={bubble} />
        </View>
        <View className="flex-shrink">
          <View className="flex-row items-center">
            <Text className="font-sans-bold text-[12px]" style={{ color: CREAM }} numberOfLines={1}>
              {s.name}
            </Text>
            {thinking ? <Dots /> : null}
            {s.bot || s.away ? <Bot size={10} color="rgba(251,239,213,0.7)" style={{ marginLeft: 3 }} /> : null}
          </View>
          <View className="flex-row items-center gap-1.5">
            <Mini icon={<Layers size={9} color={s.cards > 7 ? '#FF9B7A' : CREAM} />} n={s.cards} hot={s.cards > 7} />
            <Mini icon={<Sparkles size={9} color={CREAM} />} n={s.dev} />
            <Mini icon={<Shield size={9} color={s.army ? GOLD : CREAM} />} n={s.knights} gold={s.army} />
            <Mini icon={<Route size={9} color={s.longest ? GOLD : CREAM} />} n={s.road} gold={s.longest} />
          </View>
        </View>
        <View>
          <Points n={s.points} />
          <HeldAwards s={s} w={12} onOpen={onAward} />
        </View>
      </Wood>
    </Animated.View>
  );
}

/** Me on a phone, bottom left: my portrait, points and the bonuses I hold (and where my cards fly from and to). */
const MeCorner = memo(MeCornerView, (a, b) => sameSeat(a.s, b.s) && a.bubble === b.bubble && a.onAward === b.onAward);

function MeCornerView({ s, bubble, onAward }: { s: SeatView; bubble?: Shown; onAward: (k: AwardKind) => void }) {
  const at = useAnchor(`seat-${s.seat}`);
  const bump = useBump(`seat-${s.seat}`);
  return (
    <Animated.View ref={at} collapsable={false} style={bump} className="flex-row items-end gap-1">
      <View>
        <Portrait s={s} size={42} glow={s.turn} />
        <HeldAwards s={s} w={15} onOpen={onAward} />
        <ReplyBubble b={bubble} />
      </View>
      <Points n={s.points} />
    </Animated.View>
  );
}

/** Points on a gold-rimmed badge. */
function Points({ n }: { n: number }) {
  return (
    <View style={{ width: 26, height: 26, borderRadius: 6, overflow: 'hidden' }}>
      <GradientView from="#F6DE9C" to="#9A6E22" radius={6} className="flex-1 items-center justify-center p-[2px]">
        <View style={{ flex: 1, alignSelf: 'stretch', borderRadius: 4, backgroundColor: '#2E1C0E' }} className="items-center justify-center">
          <Text className="font-sans-bold text-[14px]" style={{ color: '#F4D27A' }}>
            {n}
          </Text>
        </View>
      </GradientView>
    </View>
  );
}

/** Where paid cards fly to on a phone, whose costs card is put away: the button that opens it. */
function BankSpot({ children }: { children: ReactNode }) {
  const bank = useAnchor('bank');
  return (
    <View ref={bank} collapsable={false}>
      {children}
    </View>
  );
}

function CountCard({ n, tone, hot }: { n: number; tone: 'res' | 'dev'; hot?: boolean }) {
  return (
    <View
      style={{
        width: 14,
        height: 19,
        borderRadius: 3,
        borderWidth: 1,
        borderColor: hot ? '#B53A2A' : tone === 'res' ? '#8A6420' : '#3A2360',
        backgroundColor: tone === 'res' ? '#F6E6C0' : '#6C4BA8',
      }}
      className="items-center justify-center"
    >
      <Text className="font-sans-bold text-[10px]" style={{ color: hot ? '#B53A2A' : tone === 'res' ? INK : '#fff' }}>
        {n}
      </Text>
    </View>
  );
}

/** What to do now, written over the island: no box, just the words. */
function TablePrompt({ view, thinking }: { view: TableView; thinking: boolean }) {
  const mine = !!(view.marks || view.canRoll || view.canEnd || view.discard > 0 || view.incoming);
  return (
    <View className="flex-row items-center">
      <Text className="font-display text-[15px]" style={{ color: mine ? '#FCE39A' : CREAM, textShadowColor: 'rgba(0,0,0,0.85)', textShadowOffset: { width: 0, height: 1.5 }, textShadowRadius: 5 }}>
        {view.prompt}
      </Text>
      {thinking ? <Dots /> : null}
    </View>
  );
}

function Mini({ icon, n, hot, gold }: { icon: ReactNode; n: number; hot?: boolean; gold?: boolean }) {
  return (
    <View className="flex-row items-center gap-0.5">
      {icon}
      <Text className="text-[9px]" style={{ color: hot ? '#FF9B7A' : gold ? GOLD : 'rgba(251,239,213,0.8)' }}>
        {n}
      </Text>
    </View>
  );
}

// ---- Build bar, hand, actions ---------------------------------------------------------------

const BUILD_ICON = { road: Route, settle: House, city: Castle, dev: Sparkles } as const;

const BUILD_NAME = { road: 'Road', settle: 'Town', city: 'City', dev: 'Development' } as const;
const BUILD_POINTS = { road: '0', settle: '1', city: '2', dev: '?' } as const;

/**
 * The build costs card, lying on the table: each thing, its cost (what I'm
 * short of faded), how many are left and what it's worth. A row I can afford
 * glows; tapping it starts building it (a development card is bought at once).
 */
function BuildCard({ view, mode, onPick, anchor = 'bank' }: { view: TableView; mode: Mode; onPick: (what: 'road' | 'settle' | 'city' | 'dev') => void; anchor?: string }) {
  const bank = useAnchor(anchor);
  return (
    <View ref={bank} collapsable={false} style={{ width: 168, transform: [{ rotate: '-2deg' }], borderRadius: 10, borderWidth: 2, borderColor: '#8A6420', overflow: 'hidden' }}>
      <GradientView from="#FFF7E2" to="#E6CE98" radius={9} className="gap-[2px] px-1.5 pb-1.5 pt-1">
        <Text className="text-center font-sans-bold text-[10px] uppercase" style={{ color: '#5A3A22', letterSpacing: 1.5 }}>
          Build costs
        </Text>
        {view.build.map((b) => {
          const Icon = BUILD_ICON[b.what];
          const on = mode.k === 'build' && mode.what === b.what;
          return (
            <Pressable
              key={b.what}
              accessibilityRole="button"
              accessibilityLabel={b.what === 'dev' ? 'Buy a development card' : `Build a ${BUILD_NAME[b.what].toLowerCase()}`}
              accessibilityHint={b.why ?? undefined}
              onPress={() => onPick(b.what)}
              className="flex-row items-center gap-1 rounded-[6px] px-1 py-[2px]"
              style={{ backgroundColor: on ? '#F6CF62' : b.ok ? '#FFF3CF' : 'transparent', borderWidth: 1, borderColor: on || b.ok ? 'rgba(200,142,30,0.7)' : 'transparent', opacity: b.ok || on ? 1 : 0.7 }}
            >
              <Icon size={11} color="#5A3A22" />
              <View style={{ width: 56 }}>
                <Text className="font-sans-bold text-[10.5px]" style={{ color: INK }}>
                  {BUILD_NAME[b.what]}
                </Text>
                <Text className="text-[7.5px]" style={{ color: '#7A5A3A' }}>
                  {b.what === 'dev' ? `${b.left} in deck` : `${b.left} left`} · {BUILD_POINTS[b.what]} pt
                </Text>
              </View>
              <View style={{ marginLeft: 'auto' }}>
                <Cost cost={b.cost} missing={b.missing} size={8} />
              </View>
            </Pressable>
          );
        })}
      </GradientView>
    </View>
  );
}

/** The development deck, face down, with how many are left; it glows when I can buy one, and a tap buys it. */
function DevDeck({ view, onBuy }: { view: TableView; onBuy: () => void }) {
  const deck = useAnchor('deck');
  const can = !!view.build.find((b) => b.what === 'dev')?.ok;
  return (
    <Pressable ref={deck} collapsable={false} accessibilityRole="button" accessibilityLabel={`Development cards: ${view.deck} left`} onPress={onBuy} style={{ transform: [{ rotate: '7deg' }] }}>
      <View style={{ position: 'absolute', left: 3, top: 3, opacity: 0.7 }}>
        <CardBack w={46} h={69} />
      </View>
      <View style={can ? { shadowColor: GOLD, shadowOpacity: 0.9, shadowRadius: 8, elevation: 8, borderRadius: 6, borderWidth: 2, borderColor: GOLD } : undefined}>
        <CardBack w={46} h={69} />
      </View>
      <Coin n={view.deck} small />
    </Pressable>
  );
}

/** Where the pips sit on a die's face, on a 3×3 grid. */
const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

function Die({ v, size, tilt }: { v: number; size: number; tilt: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.22, backgroundColor: '#F6EEDB', padding: size * 0.14, transform: [{ rotate: `${tilt}deg` }], shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 4, elevation: 5 }} className="flex-row flex-wrap">
      {Array.from({ length: 9 }, (_, i) => (
        <View key={i} style={{ width: '33.3%', height: '33.3%' }} className="items-center justify-center">
          {PIPS[v]!.includes(i) ? <View style={{ width: size * 0.18, height: size * 0.18, borderRadius: size, backgroundColor: v === 1 ? '#B5281F' : '#2B2522' }} /> : null}
        </View>
      ))}
    </View>
  );
}

/** The dice lying on the table, with the last roll (they tumble for a moment on a new one). */
function TableDice({ state }: { state: IsleState }) {
  const { faces, rolling } = useDiceFaces(state);
  const total = state.dice ? state.dice[0] + state.dice[1] : null;
  return (
    <View pointerEvents="none" className="items-center">
      <View className="flex-row items-end gap-2">
        <Die v={faces[0]} size={34} tilt={rolling ? faces[1] * 30 : -12} />
        <View style={{ marginBottom: 6 }}>
          <Die v={faces[1]} size={34} tilt={rolling ? faces[0] * -25 : 9} />
        </View>
      </View>
      <Text className="mt-0.5 font-sans-bold text-[10.5px]" style={{ color: total === 7 && !rolling ? '#FF8A70' : '#F6CF62', textShadowColor: 'rgba(0,0,0,0.8)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 2 }}>
        {rolling ? 'Rolling…' : total ? (total === 7 ? '7: the robber!' : `Rolled ${total}`) : ' '}
      </Text>
    </View>
  );
}

/** A piece, drawn in my colour: a road plank, a town, a city, or the back of a development card. */
function PieceIcon({ what, color, size = 30 }: { what: 'road' | 'settle' | 'city' | 'dev'; color: string; size?: number }) {
  const edge = 'rgba(0,0,0,0.55)';
  const shine = 'rgba(255,255,255,0.35)';
  return (
    <Svg viewBox="0 0 40 40" width={size} height={size}>
      {what === 'road' ? (
        <>
          <Path d="M5.6 29.3 33.8 14.3l2.6 4.9L8.2 34.2z" fill={color} stroke={edge} strokeWidth={1.5} strokeLinejoin="round" />
          <Path d="M8 29.6 33 16.3" stroke={shine} strokeWidth={2} />
        </>
      ) : what === 'settle' ? (
        <>
          <Path d="M8 19 20 8l12 11v14H8z" fill={color} stroke={edge} strokeWidth={1.5} strokeLinejoin="round" />
          <Path d="M10 19 20 10l10 9" fill="none" stroke={shine} strokeWidth={2} />
          <Path d="M17 33v-8h6v8z" fill={edge} />
        </>
      ) : what === 'city' ? (
        <>
          <Path d="M4 33V19l8-7 8 7v14z" fill={color} stroke={edge} strokeWidth={1.5} strokeLinejoin="round" />
          <Path d="M19 33V10h3V7h3v3h3V7h3v3h3v23z" fill={color} stroke={edge} strokeWidth={1.5} strokeLinejoin="round" />
          <Path d="M24 33V22h5v11z" fill={edge} />
          <Path d="M6 19l6-5 6 5" fill="none" stroke={shine} strokeWidth={2} />
        </>
      ) : (
        <>
          <Path d="M13 5h14a3 3 0 0 1 3 3v24a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z" fill="#5A3A20" stroke="#C99A42" strokeWidth={2} />
          <Path d="M20 12l6 3.5v7L20 26l-6-3.5v-7z" fill="none" stroke={GOLD} strokeWidth={1.6} />
        </>
      )}
    </Svg>
  );
}

const TRAY_NAME = { road: 'Road', settle: 'Town', city: 'City', dev: 'Card' } as const;
const TRAY_ORDER = ['city', 'settle', 'road', 'dev'] as const;

/**
 * On my turn, what I can build right now, as big buttons in my colour beside
 * the turn's buttons. Tapping one starts building it (the board lights where
 * it can go; tap again to stop); a card is bought at once. It folds away to a
 * small tab for the rest of the turn.
 */
function BuildTray({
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
  onPick: (what: 'road' | 'settle' | 'city' | 'dev') => void;
}) {
  const can = TRAY_ORDER.map((w) => view.build.find((b) => b.what === w)!).filter((b) => b.ok || (mode.k === 'build' && mode.what === b.what));
  if (!can.length) return null;
  if (folded) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel="Show what I can build" onPress={() => onFold(false)}>
        <Wood radius={10} className="flex-row items-center gap-1 px-2.5 py-1.5">
          <House size={13} color={GOLD} />
          <Text className="font-sans-bold text-[11px]" style={{ color: '#F6CF62' }}>
            Build · {can.length}
          </Text>
        </Wood>
      </Pressable>
    );
  }
  return (
    <Animated.View entering={FadeInRight.duration(200)} exiting={FadeOutRight.duration(160)}>
      <Wood radius={12} className="gap-1 p-1.5 pt-1">
        <View className="flex-row items-center justify-between px-0.5">
          <Text className="font-sans-bold text-[8.5px] uppercase" style={{ color: 'rgba(232,184,74,0.9)', letterSpacing: 1.2 }}>
            You can build
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Fold the build tray" onPress={() => onFold(true)} hitSlop={10}>
            <X size={12} color="rgba(251,239,213,0.6)" />
          </Pressable>
        </View>
        {can.map((b) => {
          const on = mode.k === 'build' && mode.what === b.what;
          return (
            <Pressable
              key={b.what}
              accessibilityRole="button"
              accessibilityLabel={on ? 'Stop building' : b.what === 'dev' ? 'Buy a development card' : `Build a ${TRAY_NAME[b.what].toLowerCase()}`}
              onPress={() => onPick(b.what)}
              style={({ pressed }) => [
                { width: 150, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 9, borderWidth: 1.5, paddingHorizontal: 5, paddingVertical: 3 },
                on ? { backgroundColor: '#F6CF62', borderColor: '#FFF3CF' } : { backgroundColor: 'rgba(0,0,0,0.25)', borderColor: 'rgba(232,184,74,0.6)' },
                pressed && { transform: [{ scale: 0.96 }] },
              ]}
            >
              <PieceIcon what={b.what} color={color} />
              <View className="flex-1">
                <View className="flex-row items-baseline justify-between">
                  <Text className="font-sans-bold text-[12px]" style={{ color: on ? INK : CREAM }}>
                    {on ? 'Choose a spot' : TRAY_NAME[b.what]}
                  </Text>
                  {on ? null : (
                    <Text className="text-[8.5px]" style={{ color: 'rgba(251,239,213,0.6)' }}>
                      {b.left} left
                    </Text>
                  )}
                </View>
                {on ? (
                  <Text className="text-[8.5px]" style={{ color: INK }}>
                    tap again to stop
                  </Text>
                ) : (
                  <Cost cost={b.cost} size={8} />
                )}
              </View>
            </Pressable>
          );
        })}
      </Wood>
    </Animated.View>
  );
}

/** A big square button in the corner: Trade, or Roll / End turn. */
function BigButton({ label, onPress, disabled, tone = 'wood', active, children }: { label: string; onPress: () => void; disabled?: boolean; tone?: 'wood' | 'gold' | 'green'; active?: boolean; children: ReactNode }) {
  const face = { wood: [WOOD_FROM, WOOD_TO], gold: ['#FCE39A', '#C88E1E'], green: ['#7DBB6B', '#3F7A34'] }[tone];
  const ink = tone === 'gold' ? INK : tone === 'green' ? '#fff' : CREAM;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={disabled} style={({ pressed }) => [{ opacity: disabled ? 0.45 : 1 }, pressed && { transform: [{ scale: 0.94 }] }]}>
      <View style={{ width: 62, height: 62, borderRadius: 13, borderWidth: 2, borderColor: active ? GOLD : tone === 'wood' ? '#2A180B' : '#FFF3CF', overflow: 'hidden' }}>
        <GradientView from={face[0]!} to={face[1]!} radius={11} className="flex-1 items-center justify-center gap-0.5">
          {children}
          <Text className="font-sans-bold text-[10px]" style={{ color: ink }}>
            {label}
          </Text>
        </GradientView>
      </View>
    </Pressable>
  );
}

function HandRow({ view, color, onOpen }: { view: TableView; color: string; onOpen: (card: Dev) => void }) {
  const pending = usePending();
  const devAt = useAnchor('dev-hand');
  return (
    <View className="flex-row items-end gap-2">
      <Wood radius={14} className="flex-row items-end gap-1.5 px-2 pb-1.5 pt-2.5" style={{ borderTopWidth: 3, borderTopColor: color, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }}>
        {HAND_ORDER.map((r) => (
          <HandCard key={r} r={r} n={Math.max(0, view.hand[r] - pending[r])} />
        ))}
      </Wood>
      {view.dev.length ? (
        <View ref={devAt} collapsable={false}>
          <Wood radius={14} className="flex-row items-end gap-1.5 px-2 pb-1.5 pt-2.5" style={{ borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }}>
            {view.dev.map((d) => (
              <ArtCard
                key={d.card}
                art={`dev_${d.card}`}
                fallback="#6C4BA8"
                label={DEV_INFO[d.card].label}
                size="small"
                n={d.ready + d.fresh}
                onPress={() => onOpen(d.card)}
                glow={d.playable}
                a11y={`${DEV_INFO[d.card].label}: ${d.why ?? 'ready to play'}`}
              />
            ))}
          </Wood>
        </View>
      ) : null}
    </View>
  );
}

/** One kind in my hand: its stack, where cards fly to, and a bump as each lands. */
function HandCard({ r, n }: { r: Res; n: number }) {
  const at = useAnchor(`hand-${r}`);
  const bump = useBump(`hand-${r}`);
  return (
    <Animated.View ref={at} collapsable={false} style={bump}>
      {/* The stack behind: deeper the more of them there are. */}
      {Array.from({ length: Math.min(3, Math.max(0, n - 1)) }, (_, i) => (
        <View
          key={i}
          style={{ position: 'absolute', width: 40, height: 60, borderRadius: 5, backgroundColor: '#E2C78E', borderWidth: 0.5, borderColor: '#A98142', left: (i + 1) * 2.5, top: -(i + 1) * 2, transform: [{ rotate: `${(i + 1) * 2.5}deg` }] }}
        />
      ))}
      <ResCard r={r} n={n} dim={!n} small />
    </Animated.View>
  );
}

/** A development card from my hand, large: what it does, whether it can be played now (and why not), and Play. */
function DevSheet({ card, view, onPlay, onClose }: { card: Dev; view: TableView; onPlay: () => void; onClose: () => void }) {
  const d = view.dev.find((x) => x.card === card);
  const n = d ? d.ready + d.fresh : 0;
  return (
    <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(120)} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(20,12,5,0.72)' }} className="flex-row items-center justify-center gap-5 p-4">
      <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }} />
      <Animated.View entering={ZoomIn.springify()}>
        <ArtCard art={`dev_${card}`} fallback="#6C4BA8" label={DEV_INFO[card].label} size="lg" glow={d?.playable} />
      </Animated.View>
      <Wood radius={16} className="p-4" style={{ width: 280 }}>
        <Text className="font-sans-bold text-[22px]" style={{ color: CREAM }}>
          {DEV_INFO[card].label}
        </Text>
        <Text className="text-[12px]" style={{ color: 'rgba(251,239,213,0.6)' }}>
          You hold {n}
          {d?.fresh ? ` (${d.fresh} new this turn)` : ''}
        </Text>
        <Text className="mt-2 text-[13px] leading-5" style={{ color: CREAM }}>
          {DEV_INFO[card].text}
        </Text>
        <View className="mt-3 rounded-[10px] px-2.5 py-1.5" style={{ backgroundColor: d?.playable ? 'rgba(63,122,52,0.45)' : 'rgba(0,0,0,0.35)' }}>
          <Text className="font-sans-bold text-[12px]" style={{ color: d?.playable ? '#D8F0C8' : '#FFB59E' }}>
            {d?.playable ? 'Ready to play' : (d?.why ?? 'Not in your hand')}
          </Text>
        </View>
        <View className="mt-3 flex-row gap-2">
          <Pressable accessibilityRole="button" onPress={onClose} className="rounded-full border-2 px-4 py-2" style={{ borderColor: 'rgba(241,221,174,0.5)' }}>
            <Text className="font-sans-bold text-[13px]" style={{ color: CREAM }}>
              Close
            </Text>
          </Pressable>
          {card !== 'vp' ? (
            <GoldButton label="Play card" onPress={onPlay} disabled={!d?.playable}>
              <Sparkles size={14} color={INK} />
              <Text className="font-sans-bold text-[14px]" style={{ color: INK }}>
                Play card
              </Text>
            </GoldButton>
          ) : null}
        </View>
      </Wood>
    </Animated.View>
  );
}

// ---- Panels ----------------------------------------------------------------------------------

function Panel({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose?: () => void; wide?: boolean }) {
  return (
    <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(120)} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.28)' }} className="items-center justify-center p-3">
      <View style={{ width: wide ? 520 : 380, maxHeight: '96%', borderRadius: 20, borderWidth: 1, borderColor: '#C9A66B', overflow: 'hidden' }}>
        <GradientView from="#FBF0D6" to="#EED9AE" radius={20} className="p-4">
          <View className="mb-2 flex-row items-center justify-between">
            <Text className="font-sans-bold text-[18px]" style={{ color: INK }}>
              {title}
            </Text>
            {onClose ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} className="rounded-full p-1">
                <X size={18} color={INK} />
              </Pressable>
            ) : null}
          </View>
          <ScrollView bounces={false}>{children}</ScrollView>
        </GradientView>
      </View>
    </Animated.View>
  );
}

/** A panel sliding up from the bottom, the screen's full width: room for big cards. */
function Sheet({ title, children, onClose }: { title: string; children: ReactNode; onClose?: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(120)} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(10,6,3,0.45)' }} className="justify-end">
      {onClose ? <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }} /> : null}
      <Animated.View
        entering={SlideInDown.springify().damping(18)}
        exiting={SlideOutDown.duration(160)}
        style={{ marginHorizontal: Math.max(insets.left, insets.right, 12), maxHeight: '94%', borderTopLeftRadius: 22, borderTopRightRadius: 22, borderWidth: 1, borderBottomWidth: 0, borderColor: '#C9A66B', overflow: 'hidden' }}
      >
        <GradientView from="#FBF0D6" to="#EED9AE" radius={0} className="px-4 pt-2.5" style={{ paddingBottom: Math.max(insets.bottom, 10) }}>
          <View className="mb-1.5 items-center">
            <View style={{ width: 44, height: 4, borderRadius: 2, backgroundColor: 'rgba(138,94,54,0.35)' }} />
          </View>
          <View className="mb-2 flex-row items-center justify-between">
            <Text className="font-sans-bold text-[18px]" style={{ color: INK }}>
              {title}
            </Text>
            {onClose ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} className="rounded-full bg-black/10 p-1.5">
                <X size={18} color={INK} />
              </Pressable>
            ) : null}
          </View>
          <ScrollView bounces={false}>{children}</ScrollView>
        </GradientView>
      </Animated.View>
    </Animated.View>
  );
}

function GoldButton({ children, onPress, disabled, label }: { children: ReactNode; onPress: () => void; disabled?: boolean; label: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={disabled} style={({ pressed }) => [{ opacity: disabled ? 0.4 : 1 }, pressed && { transform: [{ scale: 0.96 }] }]}>
      <View style={{ borderRadius: 22, borderWidth: 2, borderColor: '#FFF6E0', overflow: 'hidden' }}>
        <GradientView from="#F6CF62" to="#C88E1E" radius={22} className="flex-row items-center justify-center gap-1.5 px-4 py-2">
          {children}
        </GradientView>
      </View>
    </Pressable>
  );
}

function PlainButton({ text, onPress }: { text: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="rounded-full border-2 border-[#8A5E36] px-4 py-2">
      <Text className="font-sans-bold text-[13px] text-[#5A3A22]">{text}</Text>
    </Pressable>
  );
}

function Counter({ value, onChange, max, card }: { value: Partial<Hand>; onChange: (h: Partial<Hand>) => void; max?: Hand; card: [number, number] }) {
  return (
    <View className="flex-row gap-2">
      {HAND_ORDER.map((r) => {
        const n = value[r] ?? 0;
        const top = max ? max[r] : 19;
        const add = n < top ? () => (tick(), onChange({ ...value, [r]: n + 1 })) : undefined;
        return (
          <View key={r} className="items-center gap-1.5">
            <ResCard r={r} n={n} dims={card} picked={n > 0} dim={max ? !max[r] : false} onPress={add} />
            <View className="flex-row items-center gap-1">
              <Step label={`One less ${RES_INFO[r].label}`} disabled={!n} onPress={() => (tick(), onChange({ ...value, [r]: n - 1 }))}>
                <Minus size={13} color={INK} />
              </Step>
              <Step label={`One more ${RES_INFO[r].label}`} disabled={!add} onPress={() => add?.()}>
                <Plus size={13} color={INK} />
              </Step>
            </View>
          </View>
        );
      })}
    </View>
  );
}

function Step({ label, disabled, onPress, children }: { label: string; disabled?: boolean; onPress: () => void; children: ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [{ width: 26, height: 26, borderRadius: 13, opacity: disabled ? 0.3 : 1, backgroundColor: pressed ? GOLD : 'rgba(138,94,54,0.18)' }]}
      className="items-center justify-center"
    >
      {children}
    </Pressable>
  );
}

const count = (h: Partial<Hand>) => RESOURCES.reduce((n, r) => n + (h[r] ?? 0), 0);

function DiscardPanel({ hand, owed, onDone }: { hand: Hand; owed: number; onDone: (cards: Partial<Hand>) => void }) {
  const [pick, setPick] = useState<Partial<Hand>>({});
  const n = count(pick);
  const card = useTradeCard();
  return (
    <Sheet title="A 7 was rolled">
      <View className="flex-row items-end justify-between gap-4">
        <View className="flex-1">
          <Text className="mb-2 text-[13px]" style={{ color: INK }}>
            You have more than 7 cards. Choose {owed} to give back ({n} of {owed}).
          </Text>
          <Counter value={pick} onChange={(h) => count(h) <= owed && setPick(h)} max={hand} card={card} />
        </View>
        <GoldButton label={`Give back ${owed}`} disabled={n !== owed} onPress={() => onDone(pick)}>
          <Text className="font-sans-bold text-[14px]" style={{ color: INK }}>
            Give back {owed}
          </Text>
        </GoldButton>
      </View>
    </Sheet>
  );
}

/** The robber's new land is picked: confirm it, choosing who to take a card from when there's anyone. */
function StealPanel({ view, from, onPick, onCancel }: { view: TableView; from: number[]; onPick: (p: number | null) => void; onCancel: () => void }) {
  return (
    <Panel title={from.length ? 'Take a card from…' : 'Move the robber here?'} onClose={onCancel}>
      <Text className="mb-2 text-[12px] text-black/60">{from.length ? 'One card at random from their hand.' : 'Nobody with cards stands by this land.'}</Text>
      <View className="gap-2">
        {from.length ? (
          from.map((p) => {
            const s = view.seats[p]!;
            return (
              <Pressable key={p} accessibilityRole="button" onPress={() => onPick(p)} className="flex-row items-center gap-3 rounded-[12px] bg-white/60 p-2">
                <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: s.color, borderWidth: 2, borderColor: '#fff' }} />
                <Text className="flex-1 font-sans-bold text-[14px]" style={{ color: INK }}>
                  {s.name}
                </Text>
                <Text className="text-[12px]" style={{ color: INK }}>
                  {s.cards} cards
                </Text>
              </Pressable>
            );
          })
        ) : (
          <GoldButton label="Move the robber" onPress={() => onPick(null)}>
            <Text className="font-sans-bold text-[14px]" style={{ color: INK }}>
              Move the robber
            </Text>
          </GoldButton>
        )}
      </View>
    </Panel>
  );
}

function PickPanel({ title, text, count: n, onDone, onCancel }: { title: string; text: string; count: number; onDone: (r: Res[]) => void; onCancel: () => void }) {
  const [pick, setPick] = useState<Res[]>([]);
  return (
    <Panel title={title} onClose={onCancel}>
      <Text className="mb-2 text-[13px]" style={{ color: INK }}>
        {text}
      </Text>
      <View className="flex-row gap-2">
        {RESOURCES.map((r) => (
          <ResCard key={r} r={r} n={pick.filter((x) => x === r).length} picked={pick.includes(r)} onPress={() => (tick(), setPick((p) => (p.length >= n ? [...p.slice(1), r] : [...p, r])))} />
        ))}
      </View>
      <View className="mt-3 flex-row justify-end">
        <GoldButton label="Play card" disabled={pick.length !== n} onPress={() => onDone(pick)}>
          <Text className="font-sans-bold text-[14px]" style={{ color: INK }}>
            Play card
          </Text>
        </GoldButton>
      </View>
    </Panel>
  );
}

function Cards({ h, small }: { h: Partial<Hand>; small?: boolean }) {
  return (
    <View className="flex-row gap-2">
      {HAND_ORDER.filter((r) => h[r]).map((r) => (
        <ResCard key={r} r={r} n={h[r]} small={small} />
      ))}
    </View>
  );
}

const handText = (h: Partial<Hand>) =>
  HAND_ORDER.filter((r) => h[r])
    .map((r) => `${h[r]} ${RES_INFO[r].label.toLowerCase()}`)
    .join(', ');

/** As much of a wanted set as a hand holds. */
const fit = (want: Partial<Hand>, hand: Hand): Partial<Hand> => Object.fromEntries(HAND_ORDER.flatMap((r) => (want[r] ? [[r, Math.min(want[r]!, hand[r])]] : [])));

/**
 * Trading: with the players (what I give, what I want, offered round the
 * table; or my counter to someone's offer), or with the bank at my best rate
 * for each kind. My offer out shows each answer, counters included.
 */
function TradePanel({
  state,
  view,
  tab: firstTab,
  counterTo,
  onMove,
  onClose,
}: {
  state: IsleState;
  view: TableView;
  tab: 'players' | 'bank';
  counterTo?: { from: number; give: Partial<Hand>; want: Partial<Hand> };
  onMove: (a: IsleAction) => boolean;
  onClose: () => void;
}) {
  const [tab, setTab] = useState(counterTo ? 'players' : firstTab);
  const [give, setGive] = useState<Partial<Hand>>(() => (counterTo ? fit(counterTo.want, view.hand) : {}));
  const [want, setWant] = useState<Partial<Hand>>(() => (counterTo ? { ...counterTo.give } : {}));
  const card = useTradeCard();
  const out = view.outgoing;
  if (out) {
    return (
      <Sheet title="Your offer">
        <View className="flex-row items-center justify-center gap-3">
          <Cards h={out.give} />
          <ArrowLeftRight size={18} color="#8A5E36" />
          <Cards h={out.want} />
        </View>
        <View className="mt-3 gap-1.5">
          {view.seats
            .filter((s) => !s.you)
            .map((s) => {
              const r = out.replies[s.seat];
              const c = out.counters[s.seat] ?? null;
              const canTake = c ? HAND_ORDER.every((k) => view.hand[k] >= (c.want[k] ?? 0)) : true;
              return (
                <View key={s.seat} className="flex-row items-center gap-2 rounded-[12px] p-2" style={{ backgroundColor: r === true ? 'rgba(223,240,200,0.85)' : c ? '#FCEFC6' : 'rgba(255,255,255,0.6)' }}>
                  <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: s.color, borderWidth: 2, borderColor: '#fff' }} />
                  <Text className="font-sans-bold text-[13px]" style={{ color: INK, width: 70 }} numberOfLines={1}>
                    {s.name}
                  </Text>
                  <View className="flex-1 flex-row items-center justify-end gap-2">
                    {r === null ? (
                      <Text className="text-[12px] text-black/50">thinking…</Text>
                    ) : r ? (
                      <GoldButton label={`Trade with ${s.name}`} onPress={() => onMove({ t: 'accept', with: s.seat })}>
                        <Check size={14} color={INK} />
                        <Text className="font-sans-bold text-[13px]" style={{ color: INK }}>
                          Trade
                        </Text>
                      </GoldButton>
                    ) : c ? (
                      <>
                        <Text className="text-[11px] font-sans-bold text-black/55">You give</Text>
                        <Cards h={c.want} small />
                        <ArrowLeftRight size={14} color="#8A5E36" />
                        <Text className="text-[11px] font-sans-bold text-black/55">You get</Text>
                        <Cards h={c.give} small />
                        <GoldButton label={`Accept ${s.name}'s counter-offer`} disabled={!canTake} onPress={() => onMove({ t: 'accept', with: s.seat })}>
                          <Check size={14} color={INK} />
                        </GoldButton>
                      </>
                    ) : (
                      <Text className="font-sans-bold text-[12px]" style={{ color: '#A8432D' }}>
                        Rejected
                      </Text>
                    )}
                  </View>
                </View>
              );
            })}
        </View>
        <View className="mt-3 flex-row justify-end">
          <PlainButton text="Withdraw offer" onPress={() => onMove({ t: 'cancel' })} />
        </View>
      </Sheet>
    );
  }
  const same = HAND_ORDER.find((r) => give[r] && want[r]);
  const why = !count(give) ? 'Pick what you give' : !count(want) ? 'Pick what you want' : same ? `Can’t give and ask for ${RES_INFO[same].label.toLowerCase()}` : null;
  return (
    <Sheet title={counterTo ? `Counter ${state.players[counterTo.from]!.name}’s offer` : 'Trade'} onClose={onClose}>
      {counterTo ? null : (
        <View className="mb-2 flex-row gap-1 rounded-[12px] p-1" style={{ backgroundColor: 'rgba(138,94,54,0.12)' }}>
          {(['players', 'bank'] as const).map((t) => (
            <Pressable key={t} accessibilityRole="tab" accessibilityState={{ selected: tab === t }} onPress={() => (tick(), setTab(t))} className="flex-1 flex-row items-center justify-center gap-1.5 rounded-[9px] py-1.5" style={{ backgroundColor: tab === t ? GOLD : 'transparent' }}>
              {t === 'players' ? <Users size={14} color={INK} /> : <Landmark size={14} color={INK} />}
              <Text className="font-sans-bold text-[13px]" style={{ color: INK }}>
                {t === 'players' ? 'With players' : 'With the bank'}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {tab === 'bank' ? (
        <BankTrade state={state} view={view} onMove={onMove} card={card} />
      ) : (
        <>
          <View className="flex-row items-center justify-between gap-2">
            <View className="items-center">
              <Text className="mb-1.5 font-sans-bold text-[12px] uppercase text-black/55">You give</Text>
              <Counter value={give} onChange={setGive} max={view.hand} card={card} />
            </View>
            <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(138,94,54,0.15)' }} className="items-center justify-center">
              <ArrowLeftRight size={18} color="#8A5E36" />
            </View>
            <View className="items-center">
              <Text className="mb-1.5 font-sans-bold text-[12px] uppercase text-black/55">You receive</Text>
              <Counter value={want} onChange={setWant} card={card} />
            </View>
          </View>
          <View className="mt-3 flex-row items-center justify-between gap-3">
            <Text className="flex-1 font-sans-bold text-[13px]" style={{ color: why ? 'rgba(59,42,30,0.55)' : INK }}>
              {why ?? `You give ${handText(give)} → you receive ${handText(want)}`}
            </Text>
            <PlainButton
              text="Clear"
              onPress={() => {
                setGive({});
                setWant({});
              }}
            />
            <GoldButton label={counterTo ? 'Send counter-offer' : 'Propose trade'} disabled={!!why} onPress={() => !why && onMove(counterTo ? { t: 'counter', give, want } : { t: 'offer', give, want })}>
              <ArrowLeftRight size={14} color={INK} />
              <Text className="font-sans-bold text-[14px]" style={{ color: INK }}>
                {counterTo ? 'Send counter-offer' : 'Propose trade'}
              </Text>
            </GoldButton>
          </View>
        </>
      )}
    </Sheet>
  );
}

const harbourText = (k: PortKind) => (k === 'any' ? '3:1 any' : `2:1 ${RES_INFO[k].label.toLowerCase()}`);

/** With the bank: a kind to give at its best rate, a kind to get, the swap shown, then Confirm. */
function BankTrade({ state, view, onMove, card }: { state: IsleState; view: TableView; onMove: (a: IsleAction) => boolean; card: [number, number] }) {
  const [give, setGive] = useState<Res | null>(() => HAND_ORDER.find((r) => view.hand[r] >= view.rates[r]) ?? null);
  const [get, setGet] = useState<Res | null>(null);
  const rate = give ? view.rates[give] : 4;
  const why = !give
    ? 'Pick a kind to give'
    : view.hand[give] < rate
      ? `Need ${rate - view.hand[give]} more ${RES_INFO[give].label.toLowerCase()}`
      : !get
        ? 'Pick a card to receive'
        : get === give
          ? 'Pick a different card to receive'
          : state.bank[get] < 1
            ? `The bank has no ${RES_INFO[get].label.toLowerCase()} left`
            : null;
  const harbours = [...new Set(view.harbours)];
  return (
    <View>
      <Text className="mb-2 text-[11px]" style={{ color: INK }}>
        Harbours: {harbours.length ? harbours.map(harbourText).join(' · ') : 'none yet, so the bank takes 4 of a kind'}
      </Text>
      <View className="flex-row items-center justify-between gap-2">
        <View className="items-center">
          <Text className="mb-1.5 font-sans-bold text-[12px] uppercase text-black/55">You give</Text>
          <View className="flex-row gap-2">
            {HAND_ORDER.map((r) => (
              <View key={r}>
                <ResCard r={r} dims={card} n={view.hand[r]} picked={give === r} dim={view.hand[r] < view.rates[r]} onPress={() => (tick(), setGive(r))} />
                {/* The rate, on the card. */}
                <View
                  pointerEvents="none"
                  style={{ position: 'absolute', bottom: -7, alignSelf: 'center', borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1, backgroundColor: view.rates[r] < 4 ? '#1F4E9E' : '#5A3A22', borderWidth: 1.5, borderColor: '#FFF3CF' }}
                >
                  <Text className="font-sans-bold text-[11px] text-white">{view.rates[r]}:1</Text>
                </View>
              </View>
            ))}
          </View>
        </View>
        <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(138,94,54,0.15)' }} className="items-center justify-center">
          <ArrowLeftRight size={18} color="#8A5E36" />
        </View>
        <View className="items-center">
          <Text className="mb-1.5 font-sans-bold text-[12px] uppercase text-black/55">You receive</Text>
          <View className="flex-row gap-2">
            {HAND_ORDER.map((r) => (
              <ResCard key={r} r={r} dims={card} picked={get === r} dim={r === give || !state.bank[r]} onPress={() => (tick(), setGet(r))} />
            ))}
          </View>
        </View>
      </View>
      <View className="mt-4 flex-row items-center justify-between gap-2">
        <Text className="flex-1 font-sans-bold text-[13px]" style={{ color: why ? 'rgba(59,42,30,0.55)' : INK }}>
          {why ?? `Give ${rate} ${RES_INFO[give!].label.toLowerCase()} → receive 1 ${RES_INFO[get!].label.toLowerCase()}`}
        </Text>
        <GoldButton label="Confirm trade" disabled={!!why} onPress={() => !why && give && get && onMove({ t: 'bank', give, get })}>
          <Landmark size={14} color={INK} />
          <Text className="font-sans-bold text-[13px]" style={{ color: INK }}>
            Confirm
          </Text>
        </GoldButton>
      </View>
    </View>
  );
}

function Incoming({ state, view, top, onAnswer, onCounter }: { state: IsleState; view: TableView; top: number; onAnswer: (yes: boolean) => void; onCounter: () => void }) {
  const o = view.incoming!;
  return (
    <Animated.View entering={FadeInDown.springify()} style={{ position: 'absolute', top, alignSelf: 'center', minWidth: 400, borderRadius: 18, borderWidth: 1, borderColor: '#C9A66B', overflow: 'hidden' }}>
      <GradientView from="#FBF0D6" to="#EED9AE" radius={18} className="p-3">
        <Text className="mb-1.5 text-center font-sans-bold text-[14px]" style={{ color: INK }}>
          {state.players[o.from]!.name} offers a trade
        </Text>
        <View className="flex-row items-center justify-center gap-3">
          <View className="items-center gap-1.5">
            <Text className="font-sans-bold text-[11px] uppercase text-black/55">You get</Text>
            <Cards h={o.give} />
          </View>
          <ArrowLeftRight size={20} color="#8A5E36" />
          <View className="items-center gap-1.5">
            <Text className="font-sans-bold text-[11px] uppercase text-black/55">You give</Text>
            <Cards h={o.want} />
          </View>
        </View>
        <View className="mt-2.5 flex-row justify-center gap-2">
          <PlainButton text="Reject" onPress={() => onAnswer(false)} />
          <PlainButton text="Counter" onPress={onCounter} />
          <GoldButton label="Accept" disabled={!o.canAccept} onPress={() => onAnswer(true)}>
            <Check size={14} color={INK} />
            <Text className="font-sans-bold text-[13px]" style={{ color: INK }}>
              Accept
            </Text>
          </GoldButton>
        </View>
      </GradientView>
    </Animated.View>
  );
}

function Results({ state, view, onNewGame, onExit }: { state: IsleState; view: TableView; onNewGame?: () => void; onExit?: () => void }) {
  const order = [...view.seats].sort((a, b) => b.points - a.points);
  const won = view.winner === view.me;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShown(true), 1600);
    return () => clearTimeout(t);
  }, []);
  if (!shown) return <Confetti pieces={won ? 70 : 40} />;
  return (
    <Panel title={won ? 'You won the island!' : `${view.seats[view.winner!]!.name} won`} wide>
      <View className="flex-row items-center gap-2">
        <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: GOLD }} className="items-center justify-center">
          {won ? <Trophy size={22} color={INK} /> : <Crown size={22} color={INK} />}
        </View>
        <Text className="text-[13px] text-black/60">After {Math.ceil(state.turnNo / 4)} rounds</Text>
      </View>
      <View className="mt-3 gap-1.5">
        {order.map((s, i) => (
          <Animated.View key={s.seat} entering={FadeInDown.delay(250 + (order.length - 1 - i) * 220).springify()} className="flex-row items-center gap-2 rounded-[12px] p-2" style={{ backgroundColor: i === 0 ? 'rgba(246,207,98,0.5)' : 'rgba(255,255,255,0.5)' }}>
            <Text className="w-4 text-center font-sans-bold text-[15px]" style={{ color: INK }}>
              {i + 1}
            </Text>
            <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: s.color, borderWidth: 2, borderColor: '#fff' }} />
            <Text className="flex-1 font-sans-bold text-[14px]" style={{ color: INK }}>
              {s.name}
            </Text>
            <Text className="text-[11px] text-black/50">{state.players[s.seat]!.got} cards</Text>
            <Text className="w-8 text-right font-sans-bold text-[17px]" style={{ color: INK }}>
              {s.points}
            </Text>
          </Animated.View>
        ))}
      </View>
      <View className="mt-4 flex-row justify-end gap-2">
        {onExit ? <PlainButton text="Leave" onPress={onExit} /> : null}
        {onNewGame ? (
          <GoldButton label="Play again" onPress={onNewGame}>
            <Plus size={14} color={INK} />
            <Text className="font-sans-bold text-[14px]" style={{ color: INK }}>
              Play again
            </Text>
          </GoldButton>
        ) : null}
      </View>
    </Panel>
  );
}

function Log({ state, me, top, left, onClose }: { state: IsleState; me: number; top: number; left: number; onClose: () => void }) {
  const lines = logLines(state, me).slice(-12);
  const colors = tableView(state, me).seats.map((s) => s.color);
  return (
    <Animated.View entering={FadeIn.duration(150)} style={{ position: 'absolute', top, left, width: 250 }}>
      <Wood radius={14} className="p-2.5">
        <View className="mb-1 flex-row items-center justify-between">
          <Text className="font-sans-bold text-[10px] uppercase" style={{ color: 'rgba(251,239,213,0.6)' }}>
            Game log
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close the log" onPress={onClose}>
            <X size={14} color={CREAM} />
          </Pressable>
        </View>
        {lines.map((l) => (
          <View key={l.n} className="flex-row items-start gap-1.5 py-0.5">
            <View style={{ marginTop: 5, width: 6, height: 6, borderRadius: 3, backgroundColor: l.p != null ? colors[l.p] : GOLD }} />
            <Text className="flex-1 text-[11px]" style={{ color: CREAM }}>
              {l.text}
            </Text>
          </View>
        ))}
      </Wood>
    </Animated.View>
  );
}

/** Short notes about what just happened (shared with the web: notesFor), and a banner when a new turn starts. */
function Notes({ state, me, top, right, colors }: { state: IsleState; me: number; top: number; right: number; colors: string[] }) {
  const prev = useRef(state);
  const [notes, setNotes] = useState<IsleNote[]>([]);
  const [banner, setBanner] = useState<{ id: number; text: string; color: string; mine: boolean } | null>(null);
  useEffect(() => {
    const before = prev.current;
    prev.current = state;
    if (before === state) return;
    const fresh = notesFor(before, state, me);
    if (fresh.length) {
      setNotes((n) => [...n, ...fresh].slice(-3));
      setTimeout(() => setNotes((n) => n.filter((x) => !fresh.includes(x))), 3400);
    }
    const turned = (before.turn !== state.turn || before.turnNo !== state.turnNo || before.phase === 'setup') && state.phase === 'roll';
    if (turned) setBanner({ id: state.n, text: state.turn === me ? 'Your turn' : `${state.players[state.turn]!.name}’s turn`, color: colors[state.turn]!, mine: state.turn === me });
  }, [state, me, colors]);
  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(() => setBanner(null), BANNER_MS);
    return () => clearTimeout(t);
  }, [banner]);
  return (
    <>
      {banner ? (
        <Animated.View key={banner.id} entering={ZoomIn.springify()} exiting={FadeOut} pointerEvents="none" style={{ position: 'absolute', top: top + 30, alignSelf: 'center', borderRadius: 14, overflow: 'hidden', borderWidth: 2, borderColor: banner.mine ? '#FFF3CF' : '#2A180B' }}>
          <GradientView from={banner.mine ? '#FCE6A2' : '#4A2E18'} to={banner.mine ? '#E3B24A' : '#2E1C0E'} radius={12} className="flex-row items-center gap-2 px-6 py-2.5">
            <Animated.View entering={ZoomIn.delay(120).springify()} style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: banner.color, borderWidth: 2.5, borderColor: '#F4D27A' }} />
            <Text className="font-sans-bold text-[20px]" style={{ color: banner.mine ? INK : CREAM }}>
              {banner.text}
            </Text>
          </GradientView>
        </Animated.View>
      ) : null}
      <View pointerEvents="none" style={{ position: 'absolute', top, right, width: 240 }} className="items-end gap-1.5">
        {notes.map((n) => (
          <Animated.View
            key={n.id}
            entering={FadeInDown}
            exiting={FadeOut}
            className="flex-row items-center gap-1.5 rounded-[10px] px-2.5 py-1.5"
            style={{ backgroundColor: n.tone === 'good' ? '#E9F6DD' : n.tone === 'bad' ? '#FBE6DF' : '#FFF7E2', borderWidth: 1, borderColor: n.tone === 'good' ? '#BFE3A8' : n.tone === 'bad' ? '#F0B8A8' : '#E8D3A6' }}
          >
            {n.p != null ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors[n.p] }} /> : null}
            <Text className="font-sans-bold text-[11px]" style={{ color: n.tone === 'good' ? '#2F5A26' : n.tone === 'bad' ? '#8A2F1C' : INK, flexShrink: 1 }}>
              {n.text}
            </Text>
          </Animated.View>
        ))}
      </View>
    </>
  );
}

/** Keeps a failure in the 3D board inside this screen. */
class Catch extends Component<{ onError: (e: Error) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    this.props.onError(error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function Problem({ error, onExit }: { error: Error; onExit?: () => void }) {
  const where = (error.stack ?? '').split('\n').slice(0, 4).join('\n');
  return (
    <View className="absolute inset-0 items-center justify-center bg-black/70 px-10">
      <View className="max-w-[560px] gap-3 rounded-3xl bg-paper p-5">
        <Text className="font-sans-bold text-lead">The island hit a problem</Text>
        <Text className="text-small text-ink-soft">The rest of Us is fine. Please send a screenshot of this so it can be fixed.</Text>
        <Text className="font-mono text-[11px] text-ink-soft" selectable>{`${error.message}\n${where}`}</Text>
        {onExit ? (
          <Pressable accessibilityRole="button" onPress={onExit} className="self-start rounded-full bg-rose-600 px-4 py-2.5">
            <Text className="font-sans-bold text-small text-white">Leave the island</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
