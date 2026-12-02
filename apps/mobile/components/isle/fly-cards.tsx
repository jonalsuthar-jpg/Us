import {
  AWARD_INFO,
  awardsFor,
  AWARD_MS,
  flightsFor,
  FLIGHT_MS,
  type Award,
  type Flight,
  type IsleState,
  type Place,
  type Res,
} from '@us/shared/isle';
import { Route, Shield } from 'lucide-react-native';
import { createContext, type ComponentRef, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Image, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { AWARD_ART } from '@/lib/isle-faces';
import { GradientView } from '../plan/art';
import { Text } from '../ui/text';

/**
 * What moves across the phone's table, from the game's log (shared with the
 * web: flightsFor, awardsFor): resource cards rising off the lands that paid
 * and flying into my hand (or to the seat that got them), into and out of
 * the bank, across a trade, a stolen card, a development card bought or
 * played big in the middle; and the longest road / largest army award card
 * showing in the middle, then flying to its new holder's seat.
 *
 * Places on screen are views that mark themselves with useAnchor (my hand's
 * cards, the seats, the dev tray), and spots on the board come from the
 * board's own projection (toScreen). Cards that are still flying to my hand
 * aren't counted in it yet (usePending), and each landing gives its card a
 * little bump (useBump). Everything moves on the UI thread (Reanimated).
 */

type Point = { x: number; y: number };
/** A view on screen, as a ref sees it. */
type Spot = ComponentRef<typeof View>;

interface Stage {
  views: Map<string, Spot>;
  bumps: Map<string, Set<() => void>>;
  pending: Record<Res, number>;
}

const NONE: Record<Res, number> = { wood: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
const StageCtx = createContext<Stage | null>(null);

/** Marks a view as a place cards fly to and from. */
export function useAnchor(name: string) {
  const stage = useContext(StageCtx);
  const ref = useCallback(
    (v: Spot | null) => {
      if (!stage) return;
      if (v) stage.views.set(name, v);
      else stage.views.delete(name);
    },
    [stage, name],
  );
  return ref;
}

/** A little bounce when a card lands on this place. */
export function useBump(name: string) {
  const stage = useContext(StageCtx);
  const s = useSharedValue(1);
  useEffect(() => {
    if (!stage) return;
    const fn = () => {
      s.value = withSequence(withTiming(1.16, { duration: 110 }), withSpring(1, { damping: 9, stiffness: 220 }));
    };
    const set = stage.bumps.get(name) ?? new Set();
    set.add(fn);
    stage.bumps.set(name, set);
    return () => void set.delete(fn);
  }, [stage, name, s]);
  return useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
}

/** How many cards of each kind are still on their way into my hand. */
export function usePending(): Record<Res, number> {
  return useContext(StageCtx)?.pending ?? NONE;
}

const placeName = (p: Place) =>
  p.at === 'hand' ? `hand-${p.r}` : p.at === 'seat' ? `seat-${p.p}` : p.at === 'dev-hand' ? 'dev-hand' : p.at === 'deck' ? 'deck' : p.at === 'bank' ? 'bank' : null;

function measure(v: Spot): Promise<{ x: number; y: number; w: number; h: number } | null> {
  return new Promise((done) => {
    try {
      v.measureInWindow((x, y, w, h) => done(w || h ? { x, y, w, h } : null));
    } catch {
      done(null);
    }
  });
}

interface Live extends Flight {
  a: Point;
  b: Point;
  /** Where it lands, for the bump. */
  land: string | null;
  mine: Res | null;
}

interface LiveAward extends Award {
  to: Point | null;
}

/** Cards at once, at most: more than this in one go just arrive. */
const MAX_LIVE = 12;
const CARD_W = 46;
const CARD_H = 69;

export function FlyStage({
  state,
  me,
  toScreen,
  seats,
  renderCard,
  children,
}: {
  state: IsleState;
  me: number;
  /** A spot on the board (board units) on this screen, in its pixels. */
  toScreen: (x: number, y: number) => Point | null;
  seats: { name: string; color: string }[];
  /** A card's face (or back, for null) at a size. */
  renderCard: (card: Flight['card'], w: number, h: number) => ReactNode;
  children: ReactNode;
}) {
  const root = useRef<Spot>(null);
  const size = useRef({ w: 0, h: 0 });
  const views = useRef(new Map<string, Spot>()).current;
  const bumps = useRef(new Map<string, Set<() => void>>()).current;
  const [flights, setFlights] = useState<Live[]>([]);
  const [awards, setAwards] = useState<LiveAward[]>([]);
  const pending = useMemo(() => {
    const out = { ...NONE };
    for (const f of flights) if (f.mine) out[f.mine]++;
    return out;
  }, [flights]);
  const stage = useMemo<Stage>(() => ({ views, bumps, pending }), [views, bumps, pending]);

  const prev = useRef<IsleState | null>(state);
  useEffect(() => {
    const before = prev.current;
    prev.current = state;
    if (!before || before.seed !== state.seed) return;
    const list = flightsFor(before, state, me).slice(0, MAX_LIVE);
    const won = awardsFor(before, state).filter((a) => a.p != null);
    if (!list.length && !won.length) return;
    let alive = true;
    void (async () => {
      const r = root.current ? await measure(root.current) : null;
      const ox = r?.x ?? 0;
      const oy = r?.y ?? 0;
      const { w, h } = size.current;
      const cache = new Map<string, Point | null>();
      const at = async (p: Place): Promise<Point | null> => {
        if (p.at === 'board') return toScreen(p.x, p.y);
        if (p.at === 'middle') return { x: w / 2, y: h * 0.42 };
        const name = placeName(p)!;
        if (!cache.has(name)) {
          const v = views.get(name);
          const m = v ? await measure(v) : null;
          cache.set(name, m ? { x: m.x - ox + m.w / 2, y: m.y - oy + m.h / 2 } : null);
        }
        // The bank isn't on the phone's table: cards go to and come from the top of the board.
        return cache.get(name) ?? (p.at === 'bank' || p.at === 'deck' ? { x: w / 2, y: 24 } : null);
      };
      const live: Live[] = [];
      for (const f of list) {
        const a = await at(f.from);
        const b = await at(f.to);
        if (!a || !b) continue;
        live.push({ ...f, a, b, land: placeName(f.to), mine: f.to.at === 'hand' && f.to.p === me ? f.to.r : null });
      }
      const shown: LiveAward[] = [];
      for (const [i, aw] of won.entries()) shown.push({ ...aw, delay: aw.delay + i * AWARD_MS, to: await at({ at: 'seat', p: aw.p! }) });
      if (!alive) return;
      if (live.length) setFlights((fs) => [...fs, ...live]);
      if (shown.length) setAwards((as) => [...as, ...shown]);
    })();
    return () => {
      alive = false;
    };
  }, [state, me, toScreen, views]);

  const landed = useCallback(
    (id: string, place: string | null) => {
      setFlights((fs) => fs.filter((f) => f.id !== id));
      if (place) bumps.get(place)?.forEach((fn) => fn());
    },
    [bumps],
  );
  const awarded = useCallback(
    (id: string, seat: number | null) => {
      setAwards((as) => as.filter((a) => a.id !== id));
      if (seat != null) bumps.get(`seat-${seat}`)?.forEach((fn) => fn());
    },
    [bumps],
  );

  return (
    <StageCtx.Provider value={stage}>
      <View
        ref={root}
        collapsable={false}
        style={StyleSheet.absoluteFill}
        pointerEvents="box-none"
        onLayout={(e: LayoutChangeEvent) => (size.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      >
        {children}
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {flights.map((f) => (
            <FlyingCard key={f.id} f={f} onDone={landed}>
              {renderCard(f.card, CARD_W, CARD_H)}
            </FlyingCard>
          ))}
          {awards.map((a) => (
            <AwardCard key={a.id} a={a} size={size.current} seat={seats[a.p!]} onDone={awarded} />
          ))}
        </View>
      </View>
    </StageCtx.Provider>
  );
}

function FlyingCard({ f, onDone, children }: { f: Live; onDone: (id: string, place: string | null) => void; children: ReactNode }) {
  const t = useSharedValue(0);
  const ms = f.big ? 1300 : FLIGHT_MS;
  useEffect(() => {
    t.value = withDelay(f.delay, withTiming(1, { duration: ms, easing: Easing.bezier(0.3, 0.7, 0.3, 1) }));
    // Landing told from a timer, not the UI thread: simple, and it fires even if the animation is cut short.
    const timer = setTimeout(() => onDone(f.id, f.land), f.delay + ms);
    return () => clearTimeout(timer);
  }, [t, f, ms, onDone]);
  const { a, b, big } = f;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lift = Math.min(110, Math.hypot(dx, dy) * 0.3);
  const style = useAnimatedStyle(() => {
    const k = t.value;
    if (big) {
      // Played: up from the hand, held large in the middle, then gone.
      const go = Math.min(1, k / 0.45);
      return {
        opacity: k <= 0 ? 0 : k > 0.8 ? (1 - k) / 0.2 : 1,
        transform: [{ translateX: dx * go }, { translateY: dy * go - Math.sin(go * Math.PI) * 30 }, { scale: 0.6 + go * 1.9 }, { rotate: `${(1 - go) * -8}deg` }],
      };
    }
    // An arc up and over, turning a little, settling smaller where it lands.
    const scale = k < 0.45 ? 0.7 + (k / 0.45) * 0.4 : 1.1 - ((k - 0.45) / 0.55) * 0.32;
    return {
      opacity: k <= 0 ? 0 : k < 0.08 ? k / 0.08 : k > 0.94 ? (1 - k) / 0.06 : 1,
      transform: [
        { translateX: dx * k },
        { translateY: dy * k - lift * 4 * k * (1 - k) },
        { scale },
        { rotate: `${-6 * (1 - k) + Math.sin(k * Math.PI) * 8}deg` },
      ],
    };
  });
  return (
    <Animated.View
      style={[
        {
          position: 'absolute',
          left: a.x - CARD_W / 2,
          top: a.y - CARD_H / 2,
          width: CARD_W,
          height: CARD_H,
          shadowColor: '#000',
          shadowOpacity: 0.5,
          shadowRadius: 6,
          shadowOffset: { width: 0, height: 5 },
          elevation: 8,
        },
        style,
      ]}
    >
      {children}
    </Animated.View>
  );
}

const AWARD_W = 132;
const AWARD_H = 190;

/**
 * Longest road or largest army: the award card zooms up in the middle with a
 * glint across it, holds, then flies off small into its new holder's seat.
 */
function AwardCard({ a, size, seat, onDone }: { a: LiveAward; size: { w: number; h: number }; seat?: { name: string; color: string }; onDone: (id: string, seat: number | null) => void }) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withDelay(a.delay, withTiming(1, { duration: AWARD_MS, easing: Easing.linear }));
    const timer = setTimeout(() => onDone(a.id, a.p), a.delay + AWARD_MS);
    return () => clearTimeout(timer);
  }, [t, a, onDone]);
  const cx = size.w / 2;
  const cy = size.h * 0.42;
  const to = a.to ?? { x: size.w - 90, y: 60 };
  // Shares of the whole: in (0–0.2), held (to 0.7), off to the seat (to 1).
  const card = useAnimatedStyle(() => {
    const k = t.value;
    const inK = Math.min(1, k / 0.2);
    // Zooming up past full size, then settling.
    const pop = 0.3 + 0.7 * inK + 0.22 * Math.sin(inK * Math.PI);
    const go = k < 0.7 ? 0 : (k - 0.7) / 0.3;
    const e = go * go * (3 - 2 * go);
    return {
      opacity: k <= 0 ? 0 : k > 0.96 ? (1 - k) / 0.04 : 1,
      transform: [
        { translateX: (to.x - cx) * e },
        { translateY: (to.y - cy) * e - Math.sin(e * Math.PI) * 40 },
        { scale: pop * (1 - e * 0.8) },
        { rotate: `${(1 - inK) * -10 + e * 8}deg` },
      ],
    };
  });
  const glint = useAnimatedStyle(() => {
    const k = Math.min(1, Math.max(0, (t.value - 0.18) / 0.3));
    return { opacity: k > 0 && k < 1 ? 0.55 : 0, transform: [{ translateX: -AWARD_W + k * AWARD_W * 2.2 }, { rotate: '20deg' }] };
  });
  const halo = useAnimatedStyle(() => {
    const k = t.value;
    const on = k <= 0 || k > 0.72 ? 0 : Math.min(1, k / 0.15);
    return { opacity: on * 0.85, transform: [{ scale: 1.1 + 0.08 * Math.sin(k * 30) }] };
  });
  const Icon = a.what === 'longest' ? Route : Shield;
  const painted = AWARD_ART[AWARD_INFO[a.what].art];
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: cx - AWARD_W / 2, top: cy - AWARD_H / 2, width: AWARD_W, height: AWARD_H }}>
      <Animated.View style={[{ position: 'absolute', left: -60, top: -40, width: AWARD_W + 120, height: AWARD_H + 80, borderRadius: 200, backgroundColor: 'rgba(255,214,110,0.35)' }, halo]} />
      <Animated.View style={[{ width: AWARD_W, height: AWARD_H, borderRadius: 14, borderWidth: 3, borderColor: '#FFF1C4', overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 12, elevation: 12 }, card]}>
        {painted != null ? (
          <View style={{ flex: 1 }}>
            <Image source={painted} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
            <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.55)', paddingVertical: 3 }}>
              <Text className="text-center font-sans-bold text-[11px]" style={{ color: '#F4D27A' }} numberOfLines={1}>
                {seat?.name ?? ''}
              </Text>
            </View>
          </View>
        ) : (
        <GradientView from="#F8D978" to="#B07A1C" radius={12} className="flex-1 p-1.5">
          <View style={{ flex: 1, borderRadius: 9, borderWidth: 1, borderColor: 'rgba(255,241,196,0.6)' }} className="items-center justify-between overflow-hidden bg-[#3A2312] py-3">
            <Text className="font-sans-bold text-[10px] uppercase" style={{ color: '#F4D27A', letterSpacing: 1.5 }}>
              +2 points
            </Text>
            <View style={{ width: 64, height: 64, borderRadius: 32, borderWidth: 2, borderColor: '#F4D27A', backgroundColor: seat?.color ?? '#7A4C2A' }} className="items-center justify-center">
              <Icon size={34} color="#FFF8E4" />
            </View>
            <View className="items-center px-1">
              <Text className="font-display-italic text-center text-[17px]" style={{ color: '#FBEFD5' }} numberOfLines={1}>
                {a.what === 'longest' ? 'Longest Road' : 'Largest Army'}
              </Text>
              <Text className="font-sans-bold text-[11px]" style={{ color: '#F4D27A' }} numberOfLines={1}>
                {seat?.name ?? ''}
              </Text>
            </View>
          </View>
        </GradientView>
        )}
        <Animated.View style={[{ position: 'absolute', top: -40, bottom: -40, width: 28, backgroundColor: '#FFFFFF' }, glint]} />
      </Animated.View>
    </View>
  );
}

