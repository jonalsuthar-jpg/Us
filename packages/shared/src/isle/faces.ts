/**
 * The faces at the table: a painted portrait for each bot and a set guests
 * pick from on /islegame. The two of us have no face id: our seats show our
 * profile photos (private, never a public file).
 *
 * The paintings are the user's own (assets-build/isle/portraits), made into
 * isle/faces/<id>.webp by scripts/build-isle-portraits.mjs. Until a picture
 * is there, a seat shows its initial, as before.
 */
import { READY_AWARDS, READY_FACES } from './art-ready';
import type { Seat } from './rules';

export const GUEST_FACES = ['guest-01', 'guest-02', 'guest-03', 'guest-04', 'guest-05', 'guest-06', 'guest-07', 'guest-08'] as const;
export type GuestFace = (typeof GUEST_FACES)[number];

export const isGuestFace = (f: unknown): f is GuestFace => typeof f === 'string' && (GUEST_FACES as readonly string[]).includes(f);

/** The bots who make up the table: whoever isn't a person. */
export const BOTS: Seat[] = [
  { id: 'bot:meera', name: 'Meera', bot: true, face: 'bot-meera' },
  { id: 'bot:kabir', name: 'Kabir', bot: true, face: 'bot-kabir' },
  { id: 'bot:tara', name: 'Tara', bot: true, face: 'bot-tara' },
];

export const ALL_FACES: string[] = [...BOTS.map((b) => b.face!), ...GUEST_FACES];

/** Four seats: the people (one to four) and bots for the rest. */
export function seatsFor(people: { id: string; name: string; face?: string | null }[]): Seat[] {
  const humans: Seat[] = people.slice(0, 4).map((p) => ({ id: p.id, name: p.name, bot: false, ...(p.face ? { face: p.face } : {}) }));
  return [...humans, ...BOTS.slice(0, 4 - humans.length)];
}

/** Whether this face has its painting yet. */
export const faceReady = (face: string | null | undefined): face is string => !!face && READY_FACES.includes(face);

/** A face's picture under a folder (web: '/isle/faces'), or null while it has none. */
export function faceUrl(base: string, face: string | null | undefined): string | null {
  return faceReady(face) ? `${base}/${face}.webp` : null;
}

/** A bonus card's painting (web: '/isle/art'), or null while it has none: the card is drawn instead. */
export function awardArtUrl(base: string, art: string): string | null {
  return READY_AWARDS.includes(art) ? `${base}/${art}.jpg` : null;
}
