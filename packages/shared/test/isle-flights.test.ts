import { describe, expect, it } from 'vitest';
import {
  apply,
  awardsFor,
  botDelay,
  flightsFor,
  greedyMove,
  longestRun,
  newGame,
  RESOURCES,
  TOPOLOGY,
  waitingOn,
  type IsleEvent,
  type IsleState,
} from '../src/isle';

const SEATS = [
  { id: 'a', name: 'A', bot: true },
  { id: 'b', name: 'B', bot: true },
  { id: 'x', name: 'Bot 1', bot: true },
  { id: 'y', name: 'Bot 2', bot: true },
];

/** Every state of a game the greedy bots play, move by move. */
function* play(seed: number, moves = 600): Generator<[IsleState, IsleState]> {
  let s = newGame(SEATS, seed);
  for (let i = 0; i < moves && s.phase !== 'over'; i++) {
    const seat = waitingOn(s)[0]!;
    const next = apply(s, seat, greedyMove(s, seat));
    if (typeof next === 'string') throw new Error(next);
    yield [s, next];
    s = next;
  }
}

const fresh = (a: IsleState, b: IsleState): IsleEvent[] => b.log.slice(Math.max(0, b.log.length - (b.n - a.n)));

describe('where cards come from', () => {
  it('a gain says which lands paid it, adding up to the cards', () => {
    let gains = 0;
    for (const [a, b] of play(3)) {
      for (const e of fresh(a, b)) {
        if (e.k !== 'gain' || !e.from) continue;
        gains++;
        for (const r of RESOURCES) expect(e.from.filter((f) => f.r === r).reduce((n, f) => n + f.n, 0)).toBe(e.cards[r] ?? 0);
        for (const f of e.from) expect(b.board.terrain[f.h]).toBe(f.r);
      }
    }
    expect(gains).toBeGreaterThan(20);
  });

  it('a roll flies each card from its land into the hand, after the dice land', () => {
    let seen = 0;
    for (const [a, b] of play(5)) {
      const events = fresh(a, b);
      const gain = events.find((e) => e.k === 'gain' && e.p === 0);
      if (!events.some((e) => e.k === 'roll') || !gain || gain.k !== 'gain') continue;
      const flights = flightsFor(a, b, 0);
      const mine = flights.filter((f) => f.to.at === 'hand' && f.to.p === 0);
      expect(mine.length).toBe(RESOURCES.reduce((n, r) => n + Math.min(5, gain.cards[r] ?? 0), 0));
      for (const f of mine) {
        expect(f.from.at).toBe('board');
        expect(f.delay).toBeGreaterThanOrEqual(1000);
        if (f.from.at === 'board' && f.card && 'res' in f.card) {
          const res = f.card.res;
          // From a land of that kind.
          expect(TOPOLOGY.hexes.some((h, i) => h.x === (f.from as { x: number }).x && h.y === (f.from as { y: number }).y && b.board.terrain[i] === res)).toBe(true);
        }
      }
      seen++;
    }
    expect(seen).toBeGreaterThan(3);
  });

  it('cards to another seat fly to their seat, not to a hand on my screen', () => {
    for (const [a, b] of play(9, 300)) for (const f of flightsFor(a, b, 0)) if (f.to.at === 'hand') expect(f.to.p).toBe(0);
  });
});

describe('the longest road', () => {
  it('its award carries the run, as long as the road', () => {
    let awards = 0;
    for (const seed of [1, 2, 3, 4]) {
      for (const [a, b] of play(seed)) {
        for (const e of fresh(a, b)) {
          if (e.k !== 'longest' || e.p == null) continue;
          awards++;
          expect(e.edges).toEqual(longestRun(b, e.p));
          expect(e.edges!.length).toBeGreaterThanOrEqual(5);
          expect(e.edges!.every((x) => b.roads[x] === e.p)).toBe(true);
          const shown = awardsFor(a, b).find((x) => x.what === 'longest');
          expect(shown?.p).toBe(e.p);
          expect(shown?.from).toBe(a.longest);
        }
      }
    }
    expect(awards).toBeGreaterThan(0);
  });
});

describe('bot pace', () => {
  it('waits for the dice and the cards after a roll, and for an award', () => {
    let rolls = 0;
    for (const [a, b] of play(6, 400)) {
      const events = fresh(a, b);
      if (events.length === 1 && events[0]!.k === 'roll') expect(botDelay(b)).toBeGreaterThanOrEqual(1200 + 1150);
      if (events.some((e) => e.k === 'gain') && events.some((e) => e.k === 'roll')) {
        rolls++;
        expect(botDelay(b)).toBeGreaterThanOrEqual(1600 + 1150 + 900);
      }
      if (events.some((e) => e.k === 'longest' || e.k === 'army')) expect(botDelay(b)).toBeGreaterThan(2600);
      // Never so slow it drags.
      expect(botDelay(b)).toBeLessThan(10_000);
    }
    expect(rolls).toBeGreaterThan(3);
  });

  it('is the same on both phones (state only)', () => {
    for (const [, b] of play(8, 100)) expect(botDelay(JSON.parse(JSON.stringify(b)))).toBe(botDelay(b));
  });
});
