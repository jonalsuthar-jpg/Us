'use client';

/** Trade answers over the players' portraits: a tick, a cross, or "counter", for a couple of seconds. */
import { replyBubbles, type IsleState } from '@us/shared/isle';
import { Check, Repeat, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

const SHOW_MS = 2200;

export type Shown = { kind: 'yes' | 'no' | 'counter'; key: number };

/** Each seat's answer just given, while it shows. */
export function useBubbles(state: IsleState): Record<number, Shown> {
  const prev = useRef<IsleState | null>(null);
  const [shown, setShown] = useState<Record<number, Shown>>({});
  useEffect(() => {
    const fresh = replyBubbles(prev.current, state);
    prev.current = state;
    if (!fresh.length) return;
    const key = state.mv;
    setShown((s) => ({ ...s, ...Object.fromEntries(fresh.map((b) => [b.p, { kind: b.kind, key }])) }));
    const t = setTimeout(
      () => setShown((s) => Object.fromEntries(Object.entries(s).filter(([, v]) => v.key !== key))),
      SHOW_MS,
    );
    return () => clearTimeout(t);
  }, [state]);
  return shown;
}

/** The bubble itself, over the top of whatever holds it (position: relative). */
export function ReplyBubble({ b }: { b: Shown | undefined }) {
  if (!b) return null;
  const look =
    b.kind === 'yes'
      ? { bg: '#3E9A4A', icon: <Check size={14} strokeWidth={3} />, text: '' }
      : b.kind === 'no'
        ? { bg: '#B53A2A', icon: <X size={14} strokeWidth={3} />, text: '' }
        : { bg: '#C88E1E', icon: <Repeat size={12} strokeWidth={3} />, text: 'Counter' };
  return (
    <span
      key={b.key}
      className="pointer-events-none absolute -top-3 left-1/2 z-10 flex items-center gap-1 whitespace-nowrap rounded-full border-2 border-[#FFF6E0] px-1.5 py-0.5 text-[11px] font-bold text-white shadow-[0_4px_10px_rgba(0,0,0,0.5)] animate-[isle-bubble_2.2s_ease-out_both]"
      style={{ background: look.bg }}
    >
      {look.icon}
      {look.text}
    </span>
  );
}
