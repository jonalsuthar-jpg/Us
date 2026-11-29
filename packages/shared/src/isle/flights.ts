/**
 * The cards that fly across the table for what just happened, worked out from
 * two states so both apps (and both phones) show the same: resources rising
 * off the lands that paid into the hands, into and out of the bank, across a
 * trade, to a monopoly's winner, a stolen card, a development card bought or
 * played, and the longest road / largest army awards going to their holder.
 * Where a card starts and lands is a `Place`; each app finds it on its screen.
 */
import { RESOURCES, TOPOLOGY, type Res } from './board';
import { freshEvents } from './notes';
import type { Dev, Hand, IsleState } from './rules';
import { DICE_LAND_S, FLIGHT_GAP_MS } from './timing';

export type Place =
  | { at: 'hand'; p: number; r: Res }
  | { at: 'seat'; p: number }
  | { at: 'bank' }
  | { at: 'deck' }
  | { at: 'dev-hand'; p: number }
  | { at: 'board'; x: number; y: number }
  | { at: 'middle' };

export interface Flight {
  id: string;
  /** The card's face: a resource, a development card, or its back (null). */
  card: { res: Res } | { dev: Dev } | null;
  from: Place;
  to: Place;
  /** Milliseconds from now. */
  delay: number;
  /** A played development card: shown big in the middle before it goes. */
  big?: boolean;
}

export interface Award {
  id: string;
  what: 'longest' | 'army';
  /** The new holder, or null when nobody holds it now. */
  p: number | null;
  /** Who held it before. */
  from: number | null;
  /** The roads of the longest run, to light up on the board. */
  edges?: number[];
  delay: number;
}

/** At most this many of one kind fly for one event; the rest just arrive. */
export const MAX_FLYING = 5;

const hand = (p: number, r: Res, me: number): Place => (p === me ? { at: 'hand', p, r } : { at: 'seat', p });

/** The cards to fly between two states, from my seat's point of view. */
export function flightsFor(before: IsleState | null, state: IsleState, me: number): Flight[] {
  const events = freshEvents(before, state);
  if (!before || !events.length) return [];
  const out: Flight[] = [];
  const fly = (card: Flight['card'], from: Place, to: Place, delay: number, big?: boolean) =>
    out.push({ id: `${state.n}-${out.length}`, card, from, to, delay, big });
  const rolled = events.find((e) => e.k === 'roll');
  const landed = rolled ? DICE_LAND_S * 1000 : 0;
  let k = 0;
  events.forEach((e, i) => {
    const last = i > 0 ? events[i - 1] : before.log[before.log.length - 1];
    switch (e.k) {
      case 'gain': {
        const from = e.from;
        for (const r of RESOURCES) {
          const sources: { place: Place; n: number }[] = from?.length
            ? from.filter((f) => f.r === r).map((f) => ({ place: hexPlace(f.h), n: f.n }))
            : [{ place: guessFrom(state, rolled?.k === 'roll' ? rolled.d[0] + rolled.d[1] : null, last, e.p, r), n: e.cards[r] ?? 0 }];
          let left = MAX_FLYING;
          for (const s of sources) {
            for (let j = 0; j < Math.min(left, s.n); j++) fly({ res: r }, s.place, hand(e.p, r, me), landed + k++ * FLIGHT_GAP_MS);
            left -= Math.min(left, s.n);
          }
        }
        break;
      }
      case 'bank':
        for (let j = 0; j < Math.min(MAX_FLYING, e.n); j++) fly({ res: e.give }, hand(e.p, e.give, me), { at: 'bank' }, j * 70);
        fly({ res: e.get }, { at: 'bank' }, hand(e.p, e.get, me), 450);
        break;
      case 'trade': {
        const o = before.offer;
        if (!o) break;
        const c = o.replies[e.with] === true ? null : o.counters?.[e.with];
        const give: Partial<Hand> = c ? c.want : o.give;
        const get: Partial<Hand> = c ? c.give : o.want;
        let n = 0;
        for (const r of RESOURCES) for (let j = 0; j < Math.min(MAX_FLYING, give[r] ?? 0); j++) fly({ res: r }, hand(e.p, r, me), hand(e.with, r, me), n++ * 80);
        n = 0;
        for (const r of RESOURCES) for (let j = 0; j < Math.min(MAX_FLYING, get[r] ?? 0); j++) fly({ res: r }, hand(e.with, r, me), hand(e.p, r, me), 250 + n++ * 80);
        break;
      }
      case 'monopoly':
        before.players.forEach((pl, q) => {
          if (q === e.p) return;
          for (let j = 0; j < Math.min(MAX_FLYING, pl.hand[e.r]); j++) fly({ res: e.r }, { at: 'seat', p: q }, hand(e.p, e.r, me), 300 + q * 120 + j * 80);
        });
        break;
      case 'steal': {
        // I know what was taken only when it was from me or by me.
        const now = e.p === me ? state.players[me]! : e.from === me ? before.players[me]! : null;
        const then = e.p === me ? before.players[me]! : e.from === me ? state.players[me]! : null;
        const r = now && then ? RESOURCES.find((x) => now.hand[x] !== then.hand[x]) : undefined;
        fly(r ? { res: r } : null, r ? hand(e.from, r, me) : { at: 'seat', p: e.from }, r ? hand(e.p, r, me) : { at: 'seat', p: e.p }, 600);
        break;
      }
      case 'discard':
        for (let j = 0; j < Math.min(MAX_FLYING, e.n); j++) fly(null, { at: 'seat', p: e.p }, { at: 'bank' }, j * 70);
        break;
      case 'buy':
        fly(null, { at: 'deck' }, e.p === me ? { at: 'dev-hand', p: me } : { at: 'seat', p: e.p }, 0);
        break;
      case 'play':
        if (e.card !== 'vp') fly({ dev: e.card }, e.p === me ? { at: 'dev-hand', p: me } : { at: 'seat', p: e.p }, { at: 'middle' }, 0, true);
        break;
    }
  });
  return out;
}

/** Longest road and largest army changing hands between two states. */
export function awardsFor(before: IsleState | null, state: IsleState): Award[] {
  if (!before) return [];
  const out: Award[] = [];
  const events = freshEvents(before, state);
  const rolled = events.some((e) => e.k === 'roll');
  let held = { longest: before.longest, army: before.army };
  for (const e of events) {
    if (e.k !== 'longest' && e.k !== 'army') continue;
    out.push({
      id: `${state.n}-award-${out.length}`,
      what: e.k,
      p: e.p,
      from: held[e.k],
      edges: e.k === 'longest' ? e.edges : undefined,
      // After a piece lands (or the dice), so it reads as what that move earned.
      delay: (rolled ? DICE_LAND_S * 1000 : 0) + 700,
    });
    held = { ...held, [e.k]: e.p };
  }
  return out;
}

const hexPlace = (h: number): Place => ({ at: 'board', x: TOPOLOGY.hexes[h]!.x, y: TOPOLOGY.hexes[h]!.y });

/** For a gain saved before gains said where they came from. */
function guessFrom(s: IsleState, total: number | null, last: IsleState['log'][number] | undefined, p: number, r: Res): Place {
  if (total != null) {
    const h = TOPOLOGY.hexes.findIndex(
      (hex, hi) => s.board.numbers[hi] === total && hi !== s.robber && s.board.terrain[hi] === r && hex.verts.some((v) => s.towns[v]?.p === p),
    );
    if (h >= 0) return hexPlace(h);
  }
  if (last?.k === 'settle') {
    const v = TOPOLOGY.verts[last.v]!;
    return { at: 'board', x: v.x, y: v.y };
  }
  return { at: 'bank' };
}
