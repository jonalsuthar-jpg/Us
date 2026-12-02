'use client';

/**
 * Phones: whether this is one (a touch screen whose short side is under
 * 500 px, which scales the table for it), and the "turn your phone
 * sideways" screen for one held upright.
 */
import { Smartphone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn';
import { GoldButton, PARCHMENT, PlainButton } from './kit';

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
