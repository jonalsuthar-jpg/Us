import { useEffect, useRef, useState } from 'react';
import { lastRoll } from './scene/board';
import type { IsleState } from './rules';

/**
 * The dice as they're shown: a new roll tumbles for about a second, faces
 * flickering, then lands on what the game rolled.
 */
export function useDiceFaces(state: IsleState): { faces: [number, number]; rolling: boolean } {
  const roll = lastRoll(state);
  const seen = useRef(roll?.key ?? null);
  const [rolling, setRolling] = useState(false);
  const [faces, setFaces] = useState<[number, number]>(roll?.d ?? [3, 4]);
  const key = roll?.key ?? null;
  const landOn = useRef(roll?.d);
  landOn.current = roll?.d;
  useEffect(() => {
    if (key == null || key === seen.current) return;
    seen.current = key;
    setRolling(true);
    let k = 0;
    const flick = setInterval(() => setFaces([1 + ((k * 5 + 2) % 6), 1 + ((k++ * 3 + 4) % 6)]), 90);
    const done = setTimeout(() => {
      clearInterval(flick);
      if (landOn.current) setFaces(landOn.current);
      setRolling(false);
    }, 1100);
    return () => {
      clearInterval(flick);
      clearTimeout(done);
      // Cut short (a newer roll, or leaving): land at once.
      if (landOn.current) setFaces(landOn.current);
      setRolling(false);
    };
  }, [key]);
  return { faces, rolling };
}
