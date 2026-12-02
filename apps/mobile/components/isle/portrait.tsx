/**
 * Faces and bonus cards at the phone's table:
 *
 * - Portrait: a seat's painting (bots, guests) or profile photo (the two of
 *   us), else its initial (a robot for a bot), in a ring of its colour and a
 *   gold rim; it glows for whose turn it is, and wears a small robot while a
 *   bot plays for someone away.
 * - The two bonus cards, Longest Road and Largest Army: the painting when
 *   it's in the app (scripts/build-isle-portraits.mjs), else a drawn gold
 *   card; small ones tucked behind their holder, a big one with its rule and
 *   where everyone stands.
 * - Trade answers over the portraits: a tick, a cross, or "counter".
 */
import { AWARD_INFO, awardStatus, replyBubbles, type AwardKind, type IsleState, type SeatView } from '@us/shared/isle';
import { Bot, Check, Repeat, Route, Shield, X } from 'lucide-react-native';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Image, Pressable, View } from 'react-native';
import Animated, { FadeIn, FadeOut, ZoomIn, ZoomOut } from 'react-native-reanimated';
import { AWARD_ART, FACE_ART } from '@/lib/isle-faces';
import { GradientView } from '../plan/art';
import { Text } from '../ui/text';

const INK = '#3B2A1E';
const CREAM = '#FBEFD5';
const GOLD = '#E8B84A';

/** The two of us: our profile photos by profile id (private links), given by IsleView. */
export const IslePhotos = createContext<Record<string, string | null>>({});

type PortraitSeat = Pick<SeatView, 'color' | 'bot' | 'real'> & Partial<Pick<SeatView, 'id' | 'face' | 'away'>>;

export function Portrait({ s, size = 34, glow, shape = 'round' }: { s: PortraitSeat; size?: number; glow?: boolean; shape?: 'round' | 'square' }) {
  const photos = useContext(IslePhotos);
  const [broken, setBroken] = useState(false);
  const painted = s.face ? FACE_ART[s.face] : undefined;
  const photo = s.id ? photos[s.id] : null;
  const source = broken ? null : painted != null ? painted : photo ? { uri: photo } : null;
  const ring = Math.max(2, Math.round(size * 0.07));
  const outer = size + ring * 2 + 4;
  // Round, or a rounded square (the banners along the top).
  const radius = (d: number) => (shape === 'round' ? d / 2 : Math.max(3, d * 0.16));
  const ink = s.color === '#EFE8D8' ? INK : '#fff';
  return (
    <View style={{ width: outer, height: outer }}>
      <View
        style={{
          width: outer,
          height: outer,
          borderRadius: radius(outer),
          overflow: 'hidden',
          ...(glow ? { shadowColor: GOLD, shadowOpacity: 0.9, shadowRadius: 8, elevation: 8, borderWidth: 2, borderColor: '#FFE7A0' } : null),
        }}
      >
        <GradientView from="#F6DE9C" to="#8A6420" radius={radius(outer)} className="flex-1 items-center justify-center">
          <View style={{ padding: ring, borderRadius: radius(size + ring * 2), backgroundColor: s.color }}>
            <View style={{ width: size, height: size, borderRadius: radius(size), overflow: 'hidden', backgroundColor: source ? '#2E1C0E' : s.color }} className="items-center justify-center">
              {source ? (
                <Image source={source} onError={() => setBroken(true)} style={{ width: size, height: size }} resizeMode="cover" />
              ) : s.bot && !s.away ? (
                <Bot size={size * 0.5} color={ink} />
              ) : (
                <Text className="font-sans-bold" style={{ color: ink, fontSize: size * 0.42 }}>
                  {s.real.slice(0, 1).toUpperCase()}
                </Text>
              )}
            </View>
          </View>
        </GradientView>
      </View>
      {s.away ? (
        <View style={{ position: 'absolute', right: -2, bottom: -2, width: 15, height: 15, borderRadius: 8, backgroundColor: GOLD, borderWidth: 1, borderColor: '#2A180B' }} className="items-center justify-center">
          <Bot size={9} color={INK} />
        </View>
      ) : null}
    </View>
  );
}

// ---- Bonus cards ---------------------------------------------------------------------------

export const AWARD_KINDS: AwardKind[] = ['longest', 'army'];

/** A bonus card's face at any width (2:3). */
export function AwardFace({ kind, w, color, name }: { kind: AwardKind; w: number; color?: string; name?: string }) {
  const info = AWARD_INFO[kind];
  const art = AWARD_ART[info.art];
  const h = Math.round(w * 1.5);
  const r = Math.max(3, w * 0.08);
  const small = w < 60;
  if (art != null) {
    return (
      <View style={{ width: w, height: h, borderRadius: r, overflow: 'hidden' }}>
        <Image source={art} style={{ width: w, height: h }} resizeMode="cover" />
        {name && !small ? (
          <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.55)', paddingVertical: w * 0.03 }}>
            <Text className="text-center font-sans-bold" style={{ color: '#F4D27A', fontSize: w * 0.08 }} numberOfLines={1}>
              {name}
            </Text>
          </View>
        ) : null}
      </View>
    );
  }
  const Icon = kind === 'longest' ? Route : Shield;
  return (
    <View style={{ width: w, height: h, borderRadius: r, borderWidth: Math.max(1, w * 0.02), borderColor: '#FFF1C4', overflow: 'hidden' }}>
      <GradientView from="#F8D978" to="#B07A1C" radius={r} className="flex-1" style={{ padding: w * 0.045 }}>
        <View style={{ flex: 1, borderRadius: Math.max(2, w * 0.065), backgroundColor: '#3A2312', paddingVertical: w * 0.08 }} className="items-center justify-between">
          {small ? <View /> : (
            <Text className="font-sans-bold uppercase" style={{ color: '#F4D27A', fontSize: w * 0.065, letterSpacing: 1 }}>
              +2 points
            </Text>
          )}
          <View style={{ width: w * 0.48, height: w * 0.48, borderRadius: w * 0.24, borderWidth: Math.max(1, w * 0.012), borderColor: '#F4D27A', backgroundColor: color ?? '#7A5A2A' }} className="items-center justify-center">
            <Icon size={w * 0.25} color="#FFF8E4" />
          </View>
          {small ? (
            <Text className="font-sans-bold" style={{ color: '#F4D27A', fontSize: w * 0.3 }}>
              +2
            </Text>
          ) : (
            <View className="items-center px-1">
              <Text className="font-display-italic text-center" style={{ color: CREAM, fontSize: w * 0.12 }} numberOfLines={1}>
                {info.label}
              </Text>
              {name ? (
                <Text className="font-sans-bold" style={{ color: '#F4D27A', fontSize: w * 0.08 }} numberOfLines={1}>
                  {name}
                </Text>
              ) : null}
            </View>
          )}
        </View>
      </GradientView>
    </View>
  );
}

/** The bonus cards a seat holds, small and tilted, tucked at the corner of its portrait. */
export function HeldAwards({ s, w = 14, onOpen }: { s: SeatView; w?: number; onOpen?: (k: AwardKind) => void }) {
  const held = AWARD_KINDS.filter((k) => (k === 'longest' ? s.longest : s.army));
  if (!held.length) return null;
  return (
    <View style={{ position: 'absolute', right: -w * 0.4, top: -w * 0.5, flexDirection: 'row' }}>
      {held.map((k, i) => (
        <Pressable key={k} accessibilityRole="button" accessibilityLabel={`${AWARD_INFO[k].label}, 2 points`} onPress={() => onOpen?.(k)} hitSlop={8} style={{ transform: [{ rotate: `${12 + i * 10}deg` }], marginLeft: i ? -w * 0.45 : 0 }}>
          <AwardFace kind={k} w={w} color={s.color} />
        </Pressable>
      ))}
    </View>
  );
}

/** A bonus card up close: the card, its rule, and where everyone stands. Tap outside to close. */
export function AwardDetail({ state, me, seats, kind, onClose }: { state: IsleState; me: number; seats: SeatView[]; kind: AwardKind; onClose: () => void }) {
  const info = AWARD_INFO[kind];
  const st = awardStatus(state, me, kind);
  const holder = st.holder == null ? null : seats[st.holder]!;
  const order = seats.map((s) => s.seat).sort((a, b) => st.counts[b]! - st.counts[a]!);
  return (
    <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(120)} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(20,12,5,0.72)' }} className="flex-row items-center justify-center gap-5 p-4">
      <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }} />
      <Animated.View entering={ZoomIn.springify()}>
        <AwardFace kind={kind} w={150} color={holder?.color} name={holder?.real} />
      </Animated.View>
      <View style={{ width: 300, borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: '#2A180B' }}>
        <GradientView from="#6B4527" to="#3F2615" radius={16} className="p-4">
          <Text className="font-sans-bold text-[20px]" style={{ color: CREAM }}>
            {info.label}
          </Text>
          <Text className="mt-1 text-[12.5px] leading-5" style={{ color: CREAM }}>
            {info.rule}
          </Text>
          <Text className="mt-1.5 font-sans-bold text-[12px]" style={{ color: GOLD }}>
            {st.line}
          </Text>
          <View className="mt-2 gap-1">
            {order.map((p) => {
              const s = seats[p]!;
              const n = st.counts[p]!;
              return (
                <View key={p} className="flex-row items-center gap-2">
                  <Portrait s={s} size={18} />
                  <Text className="flex-1 font-sans-bold text-[12px]" style={{ color: CREAM }} numberOfLines={1}>
                    {s.name}
                  </Text>
                  <View className="flex-row gap-[3px]">
                    {Array.from({ length: Math.max(n, info.need) }, (_, i) => (
                      <View key={i} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: i < n ? s.color : 'rgba(255,255,255,0.14)', borderWidth: i === info.need - 1 ? 1 : 0, borderColor: GOLD }} />
                    ))}
                  </View>
                  <Text className="w-5 text-right font-sans-bold text-[12px]" style={{ color: st.holder === p ? '#F4D27A' : 'rgba(251,239,213,0.8)' }}>
                    {n}
                  </Text>
                </View>
              );
            })}
          </View>
        </GradientView>
      </View>
    </Animated.View>
  );
}

// ---- Trade answers -------------------------------------------------------------------------

export type Shown = { kind: 'yes' | 'no' | 'counter'; key: number };

/** Each seat's answer just given, while it shows (a couple of seconds). */
export function useBubbles(state: IsleState): Record<number, Shown> {
  const prev = useRef<IsleState | null>(null);
  const [shown, setShown] = useState<Record<number, Shown>>({});
  useEffect(() => {
    const fresh = replyBubbles(prev.current, state);
    prev.current = state;
    if (!fresh.length) return;
    const key = state.mv;
    setShown((s) => ({ ...s, ...Object.fromEntries(fresh.map((b) => [b.p, { kind: b.kind, key }])) }));
    const t = setTimeout(() => setShown((s) => Object.fromEntries(Object.entries(s).filter(([, v]) => v.key !== key))), 2200);
    return () => clearTimeout(t);
  }, [state]);
  return shown;
}

export function ReplyBubble({ b }: { b: Shown | undefined }) {
  if (!b) return null;
  const bg = b.kind === 'yes' ? '#3E9A4A' : b.kind === 'no' ? '#B53A2A' : '#C88E1E';
  return (
    <Animated.View
      key={b.key}
      entering={ZoomIn.springify()}
      exiting={ZoomOut}
      pointerEvents="none"
      style={{ position: 'absolute', top: -10, alignSelf: 'center', backgroundColor: bg, borderRadius: 12, borderWidth: 2, borderColor: '#FFF6E0', paddingHorizontal: 5, paddingVertical: 1, zIndex: 5 }}
      className="flex-row items-center gap-1"
    >
      {b.kind === 'yes' ? <Check size={12} color="#fff" strokeWidth={3} /> : b.kind === 'no' ? <X size={12} color="#fff" strokeWidth={3} /> : <Repeat size={11} color="#fff" strokeWidth={3} />}
      {b.kind === 'counter' ? <Text className="font-sans-bold text-[10px] text-white">Counter</Text> : null}
    </Animated.View>
  );
}
