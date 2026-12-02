import { faceReady, GUEST_FACES, type IsleApi, type IsleGame, type IsleGuest } from '@us/shared/isle';

/**
 * Who I am on /islegame, kept in this browser: an id, a secret key and a
 * name. Made the first time; the key is how a room knows a seat is mine, so
 * a refresh (or coming back later) puts me back in it.
 */
const GUEST = 'isle.guest';
const SOLO = 'isle.solo';

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A private window: it still works for this visit.
  }
}

/** Kept in memory as well, for a browser that won't store anything. */
let mine: IsleGuest | null = null;

export function getGuest(): IsleGuest {
  if (mine) return mine;
  const saved = read<IsleGuest>(GUEST);
  mine =
    saved && typeof saved.pid === 'string' && typeof saved.key === 'string'
      ? { pid: saved.pid, key: saved.key, name: typeof saved.name === 'string' ? saved.name : '', face: faceReady(saved.face) ? saved.face : null }
      : { pid: crypto.randomUUID(), key: crypto.randomUUID() + crypto.randomUUID(), name: '', face: null };
  // A face of my own from the start, once there are some to pick from.
  if (!mine.face) {
    const ready = GUEST_FACES.filter((f) => faceReady(f));
    if (ready.length) mine = { ...mine, face: ready[Math.floor(Math.random() * ready.length)]! };
  }
  write(GUEST, mine);
  return mine;
}

export function setGuestFace(face: string): IsleGuest {
  const g = { ...getGuest(), face };
  mine = g;
  write(GUEST, g);
  return g;
}

export function setGuestName(name: string): IsleGuest {
  const g = { ...getGuest(), name: cleanName(name) };
  mine = g;
  write(GUEST, g);
  return g;
}

export const cleanName = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 16);

/** My game alone, kept only in this browser. */
export const soloApi: IsleApi = {
  load: async () => read<IsleGame>(SOLO),
  start: async (state) => {
    const id = crypto.randomUUID();
    write(SOLO, { id, state });
    return id;
  },
  save: async (id, state) => {
    write(SOLO, { id, state });
    return state.mv;
  },
};

/** A game alone that's still being played here. */
export function soloGoing(): boolean {
  const g = read<IsleGame>(SOLO);
  return !!g && g.state?.phase !== 'over';
}
