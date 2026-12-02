import type { Json } from '../database.types';
import { StaleIsleError, type IsleApi, type IsleLink, type IsleWire } from '../isle/store';
import type { IsleState } from '../isle/rules';
import type { UsClient } from '../supabase';

/**
 * Isle rooms on the web (/islegame), for anyone: no account, just a name.
 * A browser keeps an id and a secret key (IsleGuest); the room functions
 * (create_isle_room ... save_isle_room) seat it and only take saves from the
 * people seated. Moves go between the browsers over the room's own public
 * broadcast channel, which is nothing to do with the couple channel.
 */

export interface IsleGuest {
  /** Public: the seat's id in the game. */
  pid: string;
  /** Secret: proves the seat is mine. */
  key: string;
  name: string;
  /** The portrait I picked (faces.ts GUEST_FACES). */
  face?: string | null;
}

export interface IsleRoomSeat {
  id: string;
  name: string;
  face?: string;
}

export interface IsleRoom {
  code: string;
  host: string;
  seats: IsleRoomSeat[];
  status: 'lobby' | 'playing' | 'over';
  /** The game being played (a new id each deal); null in the lobby. */
  game: string | null;
  state: IsleState | null;
  version: number;
}

/** Room codes: six letters and digits, none that look alike (no 0/O, 1/I). */
export const ROOM_CODE = /^[A-HJ-NP-Z2-9]{6}$/;

export const cleanRoomCode = (s: string) =>
  s
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);

/** Why a room call failed, in words for the screen. */
export function roomProblem(e: unknown): string {
  const m = (e as { message?: string } | null)?.message ?? '';
  if (m.includes('no room')) return 'There’s no room with that code.';
  if (m.includes('room full')) return 'That room is full: four are already in.';
  if (m.includes('already started')) return 'That game has already started.';
  if (m.includes('not your seat')) return 'That seat belongs to someone else.';
  if (m.includes('name needed')) return 'Type a name first.';
  if (m.includes('too many rooms') || m.includes('too fast')) return 'Busy just now. Try again in a moment.';
  return 'Couldn’t reach the island. Check the connection and try again.';
}

const asRoom = (data: Json | null): IsleRoom | null => (data ? (data as unknown as IsleRoom) : null);

export function isleRooms(sb: UsClient, guest: IsleGuest) {
  const who = { p_pid: guest.pid, p_key: guest.key };
  return {
    async create(): Promise<IsleRoom> {
      const { data, error } = await sb.rpc('create_isle_room', { p_name: guest.name, p_face: guest.face ?? null, ...who });
      if (error) throw error;
      return asRoom(data)!;
    },
    async join(code: string): Promise<IsleRoom> {
      const { data, error } = await sb.rpc('join_isle_room', { p_code: code, p_name: guest.name, p_face: guest.face ?? null, ...who });
      if (error) throw error;
      return asRoom(data)!;
    },
    async get(code: string): Promise<IsleRoom | null> {
      const { data, error } = await sb.rpc('get_isle_room', { p_code: code });
      if (error) throw error;
      return asRoom(data);
    },
    /** The room's game, for an IsleStore. Starting is the host's alone. */
    api(code: string): IsleApi {
      return {
        load: async () => {
          const { data, error } = await sb.rpc('get_isle_room', { p_code: code });
          if (error) throw error;
          const r = asRoom(data);
          return r?.game && r.state ? { id: r.game, state: r.state } : null;
        },
        start: async (state) => {
          const { data, error } = await sb.rpc('start_isle_room', { p_code: code, ...who, p_state: state as unknown as Json });
          if (error) throw error;
          return data;
        },
        save: async (id, state) => {
          const { data, error } = await sb.rpc('save_isle_room', { p_code: code, ...who, p_game: id, p_state: state as unknown as Json });
          if (error) {
            if (error.message?.includes('stale')) throw new StaleIsleError();
            throw error;
          }
          return data ?? 0;
        },
      };
    },
  };
}

/** What goes over a room's channel besides the game: "the room changed, look again" (a join, a deal). */
export type IsleRoomPing = { k: 'lobby'; from: string };

/**
 * A room's channel: the game's messages for its IsleStore, and lobby pings.
 * Best effort, like the couple channel: saves are what count.
 */
export function roomChannel(sb: UsClient, code: string) {
  const game = new Set<(w: IsleWire) => void>();
  const lobby = new Set<(p: IsleRoomPing) => void>();
  const ch = sb
    .channel(`isle-room:${code}`, { config: { broadcast: { self: false, ack: false } } })
    .on('broadcast', { event: 'isle' }, ({ payload }) => game.forEach((fn) => fn(payload as IsleWire)))
    .on('broadcast', { event: 'lobby' }, ({ payload }) => lobby.forEach((fn) => fn(payload as IsleRoomPing)))
    .subscribe();
  const link: IsleLink = {
    send: (w) => void ch.send({ type: 'broadcast', event: 'isle', payload: w }),
    on: (fn) => {
      game.add(fn);
      return () => void game.delete(fn);
    },
  };
  return {
    link,
    ping: (from: string) => void ch.send({ type: 'broadcast', event: 'lobby', payload: { k: 'lobby', from } satisfies IsleRoomPing }),
    onPing: (fn: (p: IsleRoomPing) => void) => {
      lobby.add(fn);
      return () => void lobby.delete(fn);
    },
    close: () => void sb.removeChannel(ch),
  };
}
