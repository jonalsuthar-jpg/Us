/**
 * Isle, kept in step between the two of us. A move shows at once on my
 * screen, goes to my partner straight away over the couple channel (just the
 * move: their phone plays it through the same rules and lands on the same
 * state), then the whole state saves. A save only lands if it's further on
 * than what's saved, so when we both moved from the same point one of us
 * gets 'stale': that phone loads what's saved, plays its own move again on
 * top (if it still can be made) and tells the other.
 *
 * The bots are played by one phone: whichever of the people here has the
 * lowest id (mine when nobody else is in the game). A bot's move is worked
 * out from the state alone and carries an id made from the move count, so if
 * both phones ever play it, it still only counts once.
 *
 * With takeover on (the open rooms, up to four people), someone the game is
 * waiting on who hasn't been seen for a minute is handed to a bot; they get
 * their seat back as soon as they're here again.
 */
import { AWARD_MS, BANNER_MS, DICE_LAND_S, FLIGHT_GAP_MS, FLIGHT_MS } from './timing';
import { greedyMove } from './bots/greedy';
import { hardMove } from './bots/hard';
import { apply, newGame, waitingOn, type IsleAction, type IsleState, type Seat } from './rules';

export interface IsleGame {
  id: string;
  state: IsleState;
}

export interface IsleApi {
  /** The game being played, or the last one finished; null before the first. */
  load(): Promise<IsleGame | null>;
  /** Starts a game (setting aside any other) and gives its id. */
  start(state: IsleState): Promise<string>;
  /** Saves a state that's further on; rejects with StaleIsleError when it isn't. */
  save(id: string, state: IsleState): Promise<number>;
}

export class StaleIsleError extends Error {
  constructor() {
    super('stale');
  }
}

/** What goes between our phones on the couple channel. */
export type IsleWire =
  | { k: 'move'; from: string; game: string; mv: number; seat: number; a: IsleAction; id: string }
  | { k: 'state'; from: string; game: string; state: IsleState }
  | { k: 'new'; from: string; game: string; state: IsleState }
  | { k: 'want'; from: string; game: string; mv: number }
  | { k: 'hello' | 'here' | 'bye'; from: string; game?: string; mv?: number };

export interface IsleLink {
  send(w: IsleWire): void;
  on(fn: (w: IsleWire) => void): () => void;
}

export interface IsleClock {
  now(): number;
  later(fn: () => void, ms: number): unknown;
  cancel(t: unknown): void;
}

const realClock: IsleClock = {
  now: () => Date.now(),
  later: (fn, ms) => setTimeout(fn, ms),
  cancel: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
};

/** How long a bot waits before moving, so we can follow what it does: long enough for what just
 *  happened (dice, cards flying, a piece landing, an award) to play out first. */
export function botDelay(s: IsleState): number {
  // Answering a trade or giving back cards is quicker than playing a turn.
  const answer = s.phase === 'discard' || s.offer != null;
  let ms = (answer ? 1200 : 1600) + (s.mv % 5) * 200;
  // What the last move did: the events since the one before it.
  let cards = 0;
  for (let i = s.log.length - 1; i >= 0; i--) {
    const e = s.log[i]!;
    if (e.k === 'gain') cards += Object.values(e.cards).reduce((n, c) => n + (c ?? 0), 0);
    else if (e.k === 'longest' || e.k === 'army') ms += AWARD_MS;
    else {
      if (e.k === 'roll') ms += DICE_LAND_S * 1000 + (cards ? FLIGHT_MS + Math.min(cards, 12) * FLIGHT_GAP_MS : 0);
      else if (e.k === 'settle' || e.k === 'city' || e.k === 'road') ms += 900;
      else if (e.k === 'play' || e.k === 'buy' || e.k === 'trade' || e.k === 'bank' || e.k === 'monopoly') ms += 1300;
      else if (e.k === 'end' || e.k === 'start') ms += BANNER_MS;
      else if (e.k === 'steal') ms += FLIGHT_MS;
      break;
    }
  }
  return ms;
}

const SAVE_GAP_MS = 250;
/**
 * A save that fails waits longer each time (1 s, 2 s, 4 s … 30 s), and after
 * this many in a row tries only once a minute until one lands. Saving without
 * a pause once flooded the server and took the whole app down with it.
 */
const SAVE_BACKOFF_MS = 1000;
const SAVE_BACKOFF_MAX_MS = 30_000;
const SAVE_GIVE_UP = 8;
const RESYNC_AFTER_GIVE_UP_MS = 60_000;
const HEARTBEAT_MS = 15_000;
const GONE_AFTER_MS = 40_000;
/** With takeover on: how long someone the game waits on can be gone before a bot plays for them. */
export const AWAY_AFTER_MS = 60_000;

export interface IsleSnapshot {
  loaded: boolean;
  game: IsleGame | null;
  /** My seat in the game, or -1. */
  seat: number;
  /** Anyone else here. */
  partnerHere: boolean;
  /** The other people here, by id. */
  here: string[];
  /** A bot is about to move (for a "thinking…" sign). */
  botThinking: number | null;
}

type Pending = { id: string; seat: number; a: IsleAction };

export class IsleStore {
  private game: IsleGame | null = null;
  private loaded = false;
  /** My moves (and bot moves I played) not yet seen in a save. */
  private pending: Pending[] = [];
  private saving = false;
  private lastSaveAt = 0;
  /** Saves that failed in a row (a stale save whose reload worked doesn't count). */
  private failures = 0;
  /** No save before this (backing off). */
  private notBefore = 0;
  private saveTimer: unknown = null;
  /** When each other person was last heard from; only those here are kept. */
  private seen = new Map<string, number>();
  /** When this game was opened or adopted: nobody is handed to a bot before they've had a minute to say hello. */
  private since = 0;
  private awayTimer: unknown = null;
  private botTimer: unknown = null;
  private botFor = -1;
  private beat: unknown = null;
  private catchUp: unknown = null;
  private offLink: (() => void) | null = null;
  private listeners = new Set<() => void>();
  private snap: IsleSnapshot | null = null;
  private closed = false;

  constructor(
    private readonly api: IsleApi,
    private readonly link: IsleLink,
    readonly me: string,
    private readonly clock: IsleClock = realClock,
    private readonly opts: { takeover?: boolean } = {},
  ) {}

  /** The game screen opened: load, say hello, start listening. */
  open() {
    this.closed = false;
    this.since = this.clock.now();
    this.offLink = this.link.on((w) => this.receive(w));
    this.link.send({ k: 'hello', from: this.me });
    const tick = () => {
      if (this.closed) return;
      // Saying where I am too: anyone behind catches up.
      this.link.send({ k: 'here', from: this.me, game: this.game?.id, mv: this.game?.state.mv });
      const now = this.clock.now();
      for (const [id, at] of [...this.seen]) if (now - at > GONE_AFTER_MS) this.setHere(id, false);
      this.beat = this.clock.later(tick, HEARTBEAT_MS);
    };
    this.beat = this.clock.later(tick, HEARTBEAT_MS);
    return this.load();
  }

  close() {
    this.closed = true;
    this.link.send({ k: 'bye', from: this.me });
    this.offLink?.();
    this.offLink = null;
    for (const t of [this.beat, this.botTimer, this.saveTimer, this.catchUp, this.awayTimer]) if (t != null) this.clock.cancel(t);
    this.beat = this.botTimer = this.saveTimer = this.catchUp = this.awayTimer = null;
    this.botFor = -1;
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  snapshot(): IsleSnapshot {
    if (!this.snap) {
      const seat = this.game ? this.game.state.players.findIndex((p) => p.id === this.me) : -1;
      this.snap = {
        loaded: this.loaded,
        game: this.game,
        seat,
        partnerHere: this.seen.size > 0,
        here: [...this.seen.keys()],
        botThinking: this.botTimer != null ? this.botFor : null,
      };
    }
    return this.snap;
  }

  /** What's saved; my unsaved moves are played again on top of it. */
  async load() {
    const row = await this.api.load();
    this.loaded = true;
    if (!row) {
      // Nothing saved (the game's gone): nothing of mine is left to save.
      this.pending = [];
      if (!this.game) this.changed();
      return;
    }
    if (this.game?.id === row.id) this.rebase(row.state, true);
    else this.adopt(row);
  }

  /** A fresh game; whatever was being played is set aside. */
  async start(seats: Seat[], seed = Math.floor(Math.random() * 2 ** 31)) {
    const state = newGame(seats, seed);
    const id = await this.api.start(state);
    this.adopt({ id, state });
    this.link.send({ k: 'new', from: this.me, game: id, state });
  }

  /** Makes a move for my seat (or a bot's); null when done, otherwise why not. */
  move(seat: number, a: IsleAction, id = moveId()): string | null {
    const g = this.game;
    if (!g) return 'no game';
    const who = g.state.players[seat];
    if (!who) return 'not at the table';
    if (a?.t === 'away') {
      // Anyone may hand someone else's seat to a bot (with takeover on); only they take it back.
      if (a.on ? !this.opts.takeover || who.id === this.me : who.id !== this.me) return 'not your seat';
    } else if (who.id !== this.me && !who.bot) return 'not your seat';
    const next = apply(g.state, seat, a, id);
    if (typeof next === 'string') return next;
    const mv = g.state.mv;
    this.game = { id: g.id, state: next };
    this.pending.push({ id, seat, a });
    this.link.send({ k: 'move', from: this.me, game: g.id, mv, seat, a, id });
    this.changed();
    this.queueSave();
    return null;
  }

  /** Something from my partner's phone. A bad message is dropped, never thrown at the channel. */
  receive(w: IsleWire) {
    try {
      this.take(w);
    } catch (e) {
      console.warn('[isle] message dropped', e);
    }
  }

  private take(w: IsleWire) {
    if (w.from === this.me || this.closed) return;
    switch (w.k) {
      case 'hello':
        this.link.send({ k: 'here', from: this.me });
        this.setHere(w.from, true);
        return;
      case 'here': {
        this.setHere(w.from, true);
        const g = this.game;
        if (g && w.game === g.id && typeof w.mv === 'number' && w.mv > g.state.mv) this.want();
        return;
      }
      case 'bye':
        this.setHere(w.from, false);
        return;
    }
    this.setHere(w.from, true);
    const g = this.game;
    switch (w.k) {
      case 'new':
        if (g?.id !== w.game) {
          this.adopt({ id: w.game, state: w.state });
          // If we both started one at once, the server knows which is being played.
          this.loadSoon();
        }
        return;
      case 'move': {
        if (!g || g.id !== w.game) return this.want();
        if (g.state.recent.includes(w.id)) return;
        if (w.mv > g.state.mv) return this.want();
        // Behind it: we both moved from the same point; the server sorts out whose counts.
        if (w.mv < g.state.mv) return;
        const next = apply(g.state, w.seat, w.a, w.id);
        if (typeof next === 'string') return this.want();
        this.game = { id: g.id, state: next };
        this.changed();
        return;
      }
      case 'state':
        if (g?.id === w.game && w.state.mv > g.state.mv) this.rebase(w.state, false);
        else if (!g || g.id !== w.game) void this.load().catch(() => {});
        return;
      case 'want':
        if (g?.id === w.game && g.state.mv > w.mv) {
          this.link.send({ k: 'state', from: this.me, game: g.id, state: g.state });
        }
        return;
    }
  }

  private want() {
    const g = this.game;
    if (g) this.link.send({ k: 'want', from: this.me, game: g.id, mv: g.state.mv });
    // And if nobody answers, what's saved.
    this.loadSoon();
  }

  private loadSoon() {
    if (this.catchUp != null) return;
    this.catchUp = this.clock.later(() => {
      this.catchUp = null;
      if (!this.closed) void this.load().catch(() => {});
    }, 1500);
  }

  private adopt(g: IsleGame) {
    if (this.game?.id !== g.id) this.since = this.clock.now();
    this.game = g;
    this.pending = [];
    this.changed();
  }

  /**
   * Moves onto a state from the server or my partner, playing my unsaved
   * moves again on top. From the server (force) it's taken even when it's
   * no further on: that's what counts.
   */
  private rebase(base: IsleState, force: boolean) {
    const g = this.game;
    if (!g) return;
    if (!force && base.mv <= g.state.mv) return;
    // Over on the server: nothing more can be saved.
    if (force && base.phase === 'over') this.pending = [];
    let s = base;
    const kept: Pending[] = [];
    let played = false;
    for (const p of this.pending) {
      if (s.recent.includes(p.id)) {
        // Already in a state from another phone, which may never be saved: mine
        // until a save of it lands. From the server it's saved.
        if (!force) kept.push(p);
        continue;
      }
      const next = apply(s, p.seat, p.a, p.id);
      if (typeof next === 'string') continue;
      s = next;
      kept.push(p);
      played = true;
    }
    this.pending = kept;
    this.game = { id: g.id, state: s };
    if (kept.length) this.queueSave();
    if (played) this.link.send({ k: 'state', from: this.me, game: g.id, state: s });
    this.changed();
  }

  private queueSave() {
    if (this.saving || this.saveTimer != null || !this.pending.length || !this.game) return;
    const wait = Math.max(0, this.lastSaveAt + SAVE_GAP_MS - this.clock.now(), this.notBefore - this.clock.now());
    this.saveTimer = this.clock.later(() => {
      this.saveTimer = null;
      void this.save();
    }, wait);
  }

  private async save() {
    const g = this.game;
    if (!g || !this.pending.length || this.saving) return;
    this.saving = true;
    this.lastSaveAt = this.clock.now();
    let failed = false;
    try {
      await this.api.save(g.id, g.state);
      this.pending = this.pending.filter((p) => !g.state.recent.includes(p.id));
    } catch (e) {
      if (e instanceof StaleIsleError) {
        // Behind what's saved: load it and play mine again on top. A load that fails counts as a failure.
        failed = !(await this.load().then(
          () => true,
          () => false,
        ));
        // Another phone may already be further on than what's saved.
        const now = this.game;
        if (now && !this.closed) this.link.send({ k: 'want', from: this.me, game: now.id, mv: now.state.mv });
      } else {
        // Too fast, or the network.
        failed = true;
      }
    } finally {
      this.saving = false;
    }
    if (this.closed) return;
    if (!failed) {
      this.failures = 0;
      this.notBefore = 0;
    } else if (++this.failures >= SAVE_GIVE_UP) {
      // The server's having a bad time: only one try a minute from now on, until one lands.
      if (this.failures === SAVE_GIVE_UP) console.warn('[isle] saving keeps failing; trying once a minute');
      this.notBefore = this.clock.now() + RESYNC_AFTER_GIVE_UP_MS;
      this.loadLater(RESYNC_AFTER_GIVE_UP_MS);
    } else {
      const backoff = Math.min(SAVE_BACKOFF_MAX_MS, SAVE_BACKOFF_MS * 2 ** (this.failures - 1));
      this.notBefore = this.clock.now() + backoff * (0.75 + Math.random() * 0.5);
    }
    this.queueSave();
  }

  private loadLater(ms: number) {
    if (this.catchUp != null) return;
    this.catchUp = this.clock.later(() => {
      this.catchUp = null;
      if (!this.closed) void this.load().catch(() => {});
    }, ms);
  }

  private setHere(id: string, here: boolean) {
    const was = this.seen.has(id);
    if (here) this.seen.set(id, this.clock.now());
    else this.seen.delete(id);
    if (was !== here) this.changed();
  }

  /** Whether this phone plays the bots right now: mine has the lowest id of the people at the table who are here. */
  drivesBots(): boolean {
    const g = this.game;
    if (!g) return false;
    return !g.state.players.some((p) => p.id !== this.me && (!p.bot || p.away) && this.seen.has(p.id) && p.id < this.me);
  }

  /**
   * With takeover on: my own seat back if a bot was playing it; and on the
   * phone that plays the bots, someone the game waits on who's been gone a
   * minute handed to a bot.
   */
  private awayNext() {
    if (this.awayTimer != null) {
      this.clock.cancel(this.awayTimer);
      this.awayTimer = null;
    }
    const s = this.game?.state;
    if (!this.opts.takeover || !s || s.phase === 'over' || this.closed) return;
    const mine = s.players.findIndex((p) => p.id === this.me);
    if (mine >= 0 && s.players[mine]!.away) {
      this.awayTimer = this.clock.later(() => {
        this.awayTimer = null;
        const mv = this.game?.state.mv;
        try {
          this.move(mine, { t: 'away', on: false }, `back:${mv}:${mine}`);
        } catch (e) {
          console.warn('[isle] seat back failed', e);
        }
      }, 0);
      return;
    }
    if (!this.drivesBots()) return;
    const lastSeen = (id: string) => Math.max(this.seen.get(id) ?? 0, this.since);
    const due = waitingOn(s)
      .filter((p) => !s.players[p]!.bot && s.players[p]!.id !== this.me)
      .map((p) => lastSeen(s.players[p]!.id) + AWAY_AFTER_MS);
    if (!due.length) return;
    this.awayTimer = this.clock.later(
      () => {
        this.awayTimer = null;
        const now = this.game?.state;
        if (!now || now.phase === 'over' || !this.drivesBots()) return;
        // This runs from a timer: anything thrown here would close the app on a phone.
        try {
          const at = this.clock.now();
          const gone = waitingOn(now).filter((p) => {
            const pl = now.players[p]!;
            return !pl.bot && pl.id !== this.me && at - lastSeen(pl.id) >= AWAY_AFTER_MS;
          });
          for (const p of gone) this.move(p, { t: 'away', on: true }, `away:${this.game!.state.mv}:${p}`);
          if (!gone.length) this.changed();
        } catch (e) {
          console.warn('[isle] takeover failed', e);
        }
      },
      Math.max(0, Math.min(...due) - this.clock.now()),
    );
  }

  /** A bot's turn to act and this phone plays them: move after a moment. */
  private botsNext() {
    const g = this.game;
    const s = g?.state;
    const seat = s && s.phase !== 'over' ? waitingOn(s).find((p) => s.players[p]!.bot) : undefined;
    if (seat == null || !this.drivesBots() || this.closed) {
      if (this.botTimer != null) {
        this.clock.cancel(this.botTimer);
        this.botTimer = null;
        this.botFor = -1;
      }
      return;
    }
    if (this.botTimer != null) return;
    const mv = s!.mv;
    this.botFor = seat;
    this.botTimer = this.clock.later(() => {
      this.botTimer = null;
      this.botFor = -1;
      const now = this.game?.state;
      // This runs from a timer: anything thrown here would close the app on a phone.
      try {
        if (now && now.mv === mv && this.drivesBots()) this.botMove(now, seat);
        else this.changed();
      } catch (e) {
        console.warn('[isle] bot move failed', e);
      }
    }, botDelay(s!));
  }

  private botMove(s: IsleState, seat: number) {
    const id = `bot:${s.mv}:${seat}`;
    let a: IsleAction;
    try {
      a = hardMove(s, seat);
    } catch (e) {
      console.warn('[isle] bot failed', e);
      a = greedyMove(s, seat);
    }
    if (this.move(seat, a, id) === null) return;
    // Never leave the table stuck on a bot.
    const fallback = greedyMove(s, seat);
    if (this.move(seat, fallback, id) === null) return;
    console.warn('[isle] bot has no move', s.phase);
    this.changed();
  }

  private changed() {
    this.botsNext();
    this.awayNext();
    this.snap = null;
    for (const fn of [...this.listeners]) fn();
  }
}

function moveId(): string {
  return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
}
