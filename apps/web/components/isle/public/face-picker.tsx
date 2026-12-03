'use client';

/** The portraits a guest picks from: only those painted so far (none, no picker). */
import { faceReady, GUEST_FACES } from '@us/shared/isle';
import { cn } from '@/lib/cn';
import { Portrait } from '../kit';

export const readyGuestFaces = () => GUEST_FACES.filter((f) => faceReady(f));

export function FacePicker({ face, name, onPick }: { face: string | null | undefined; name: string; onPick: (f: string) => void }) {
  const faces = readyGuestFaces();
  if (!faces.length) return null;
  return (
    <div>
      <div className="font-serif text-[13px] font-bold text-[#5A3A22]">Your face at the table</div>
      <div className="mt-1.5 grid w-fit grid-cols-4 gap-2">
        {faces.map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => onPick(f)}
            aria-label={`Face ${Number(f.slice(-2))}`}
            aria-pressed={face === f}
            className={cn('rounded-full p-0.5 transition', face === f ? 'bg-[#C88E1E] ring-2 ring-[#C88E1E]' : 'opacity-75 hover:opacity-100')}
          >
            <Portrait s={{ color: '#8A6420', bot: false, real: name || '?', face: f }} size={40} />
          </button>
        ))}
      </div>
    </div>
  );
}
