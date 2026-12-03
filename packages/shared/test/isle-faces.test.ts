import { describe, expect, it } from 'vitest';
import {
  apply,
  awardStatus,
  BOTS,
  faceUrl,
  isGuestFace,
  newGame,
  hardMove,
  replyBubbles,
  seatsFor,
  tableView,
  waitingOn,
  type IsleState,
} from '../src/isle';

/** A game played by the hard bot until something holds. */
function playUntil(s: IsleState, done: (s: IsleState) => boolean): IsleState {
  for (let i = 0; i < 5000 && !done(s) && s.phase !== 'over'; i++) {
    const seat = waitingOn(s)[0]!;
    const next = apply(s, seat, hardMove(s, seat));
    if (typeof next === 'string') throw new Error(next);
    s = next;
  }
  return s;
}

describe('isle faces', () => {
  it('fills the table with people first, then bots with their faces', () => {
    const seats = seatsFor([
      { id: 'p1', name: 'Asha', face: 'guest-03' },
      { id: 'p2', name: 'Ravi' },
    ]);
    expect(seats).toEqual([
      { id: 'p1', name: 'Asha', bot: false, face: 'guest-03' },
      { id: 'p2', name: 'Ravi', bot: false },
      BOTS[0],
      BOTS[1],
    ]);
    expect(seatsFor([{ id: 'a', name: 'A' }]).filter((x) => x.bot)).toHaveLength(3);
    expect(BOTS.every((b) => b.face?.startsWith('bot-'))).toBe(true);
  });

  it('carries faces into the game and the seat views; old games without them still show', () => {
    const s = newGame(seatsFor([{ id: 'p1', name: 'Asha', face: 'guest-03' }]), 3);
    const view = tableView(s, s.players.findIndex((p) => p.id === 'p1'));
    const asha = view.seats.find((x) => x.id === 'p1')!;
    expect(asha.face).toBe('guest-03');
    expect(view.seats.find((x) => x.id === 'bot:meera')!.face).toBe('bot-meera');
    // A game saved before faces: the bots still have theirs, people have none.
    const old = JSON.parse(JSON.stringify(s)) as IsleState;
    for (const p of old.players) delete p.face;
    const seats = tableView(old, 0).seats;
    expect(seats.every((x) => x.face === (x.bot ? BOTS.find((b) => b.id === x.id)!.face : null) && x.away === false)).toBe(true);
    expect(seats.filter((x) => x.face).map((x) => x.face).sort()).toEqual(['bot-kabir', 'bot-meera', 'bot-tara']);
  });

  it('only known faces are guest faces; a face without its painting has no picture', () => {
    expect(isGuestFace('guest-08')).toBe(true);
    expect(isGuestFace('guest-09')).toBe(false);
    expect(isGuestFace('../x')).toBe(false);
    expect(faceUrl('/isle/faces', 'nope')).toBeNull();
    expect(faceUrl('/isle/faces', null)).toBeNull();
  });
});

describe('isle bonus cards', () => {
  const seats = seatsFor([{ id: 'me', name: 'Me' }]);

  it('nobody yet: says what it takes and who is closest', () => {
    const s = newGame(seats, 5);
    const st = awardStatus(s, 0, 'army');
    expect(st.holder).toBeNull();
    expect(st.toTake).toBe(3);
    expect(st.line).toBe('Nobody yet. It takes 3 knights.');
  });

  it('held: names the holder, and what it takes me to get it', () => {
    const s = playUntil(newGame(seats, 7), (x) => x.longest != null);
    expect(s.longest).not.toBeNull();
    const holder = s.longest!;
    const me = (holder + 1) % 4;
    const st = awardStatus(s, me, 'longest');
    expect(st.holder).toBe(holder);
    expect(st.toTake).toBe(st.counts[holder]! + 1);
    expect(st.line).toContain(`with ${st.counts[holder]} roads`);
    expect(st.line).toContain(`You have ${st.counts[me]}`);
    expect(awardStatus(s, holder, 'longest').line).toMatch(/^You have it with/);
  });
});

describe('isle trade answers', () => {
  it('a bubble for each new answer to the offer, once', () => {
    const s0 = newGame(seatsFor([{ id: 'me', name: 'Me' }]), 2);
    const offer = { from: 0, give: { wood: 1 }, want: { ore: 1 }, replies: [null, null, null, null] as (boolean | null)[] };
    const a: IsleState = { ...s0, offer };
    const b: IsleState = { ...s0, offer: { ...offer, replies: [null, true, null, null] } };
    const c: IsleState = { ...s0, offer: { ...offer, replies: [null, true, false, false], counters: [null, null, null, { give: { ore: 1 }, want: { wool: 1 } }] } };
    expect(replyBubbles(a, b)).toEqual([{ p: 1, kind: 'yes' }]);
    expect(replyBubbles(b, c)).toEqual([
      { p: 2, kind: 'no' },
      { p: 3, kind: 'counter' },
    ]);
    expect(replyBubbles(c, c)).toEqual([]);
    expect(replyBubbles(c, { ...s0, offer: null })).toEqual([]);
  });
});
