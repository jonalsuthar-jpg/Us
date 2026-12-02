-- ============================================================================
-- Isle rooms: the game open to anyone on the web (/islegame), not tied to us.
--
--   isle_rooms       one per room: a six-letter code, up to four people by
--                    name, and the game's JSON state once it has started
--   isle_room_keys   each person's secret, kept as a sha256 hash
--
-- Rules
--   * Nobody signs in. A browser makes itself an id (pid) and a secret (key)
--     and keeps them; joining a room records the key's hash, and every save
--     has to bring the key again.
--   * The tables can't be read or written directly by anyone: only through
--     the functions below, open to anon and signed in alike.
--   * Anyone with the code can see the room and its game (the code is the
--     invitation). Only the people seated in it can save.
--   * People join while the room is in the lobby. The host deals; the empty
--     seats are bots. Dealing again (a new game) is the host's too, and gives
--     the game a new id so a save from the old one can't land on it.
--   * Saves only go forwards (the state's move count), as in save_isle.
--   * Rooms untouched for a week are deleted.
-- ============================================================================

create table public.isle_rooms (
  code       text primary key check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  host       text not null,
  -- The people, in the order they joined: [{ "id": pid, "name": "..." }].
  seats      jsonb not null default '[]'::jsonb check (jsonb_typeof(seats) = 'array' and jsonb_array_length(seats) <= 4),
  -- The game being played (a new one on every deal); null in the lobby.
  game       uuid,
  state      jsonb check (state is null or (jsonb_typeof(state) = 'object' and pg_column_size(state) <= 65536)),
  version    integer not null default 0,
  status     text not null default 'lobby' check (status in ('lobby', 'playing', 'over')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index isle_rooms_created on public.isle_rooms (created_at);
create index isle_rooms_updated on public.isle_rooms (updated_at);

create table public.isle_room_keys (
  code     text not null references public.isle_rooms (code) on delete cascade,
  pid      text not null,
  key_hash bytea not null,
  primary key (code, pid)
);

alter table public.isle_rooms enable row level security;
alter table public.isle_room_keys enable row level security;
revoke all on public.isle_rooms from anon, authenticated;
revoke all on public.isle_room_keys from anon, authenticated;

-- A person's id and key as a browser makes them; anything else is turned away.
create or replace function public.isle_room_check(p_pid text, p_key text)
returns void
language plpgsql
set search_path = public
as $$
begin
  if p_pid is null or p_pid !~ '^[A-Za-z0-9-]{8,64}$' or p_key is null or length(p_key) not between 16 and 128 then
    raise exception 'bad player' using errcode = '22023';
  end if;
end;
$$;

-- A name to show: trimmed, one line, at most 16 letters.
create or replace function public.isle_room_name(p_name text)
returns text
language sql
immutable
set search_path = public
as $$
  select left(nullif(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), ''), 16);
$$;

-- Whether this key is the one this person joined the room with.
create or replace function public.isle_room_holds(p_code text, p_pid text, p_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.isle_room_keys
    where code = p_code and pid = p_pid and key_hash = sha256(convert_to(p_key, 'UTF8'))
  );
$$;

-- What anyone with the code sees.
create or replace function public.isle_room_view(r public.isle_rooms)
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'code', r.code, 'host', r.host, 'seats', r.seats, 'status', r.status,
    'game', r.game, 'state', r.state, 'version', r.version
  );
$$;

-- A new room with me in it, as its host. Returns the room.
create or replace function public.create_isle_room(p_name text, p_pid text, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
set lock_timeout = '1s'
as $$
declare
  v_name text := public.isle_room_name(p_name);
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
  v_bytes bytea;
  j integer;
  v_row public.isle_rooms;
begin
  perform public.isle_room_check(p_pid, p_key);
  if v_name is null then
    raise exception 'name needed' using errcode = '22023';
  end if;
  -- A brake on the whole thing, so nobody can fill the table.
  if (select count(*) from public.isle_rooms where created_at > now() - interval '1 hour') >= 300 then
    raise exception 'too many rooms' using errcode = '53400';
  end if;

  for i in 1..10 loop
    -- A v4 uuid's random bytes (all but its 6th and 8th carry chance).
    v_bytes := uuid_send(gen_random_uuid());
    v_code := '';
    foreach j in array array[0, 1, 2, 3, 4, 9] loop
      v_code := v_code || substr(v_alphabet, 1 + get_byte(v_bytes, j) % 32, 1);
    end loop;
    begin
      insert into public.isle_rooms (code, host, seats)
      values (v_code, p_pid, jsonb_build_array(jsonb_build_object('id', p_pid, 'name', v_name)))
      returning * into v_row;
      exit;
    exception when unique_violation then
      v_row := null;
    end;
  end loop;
  if v_row.code is null then
    raise exception 'no code free' using errcode = '53400';
  end if;

  insert into public.isle_room_keys (code, pid, key_hash) values (v_row.code, p_pid, sha256(convert_to(p_key, 'UTF8')));
  return public.isle_room_view(v_row);
end;
$$;

-- Into a room: a seat if it's still in the lobby and has one free, or back
-- into my own seat any time with my key. Returns the room.
create or replace function public.join_isle_room(p_code text, p_name text, p_pid text, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
set lock_timeout = '1s'
as $$
declare
  v_name text := public.isle_room_name(p_name);
  v_row public.isle_rooms;
begin
  perform public.isle_room_check(p_pid, p_key);
  select * into v_row from public.isle_rooms where code = upper(p_code) for update;
  if v_row.code is null then
    raise exception 'no room' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.isle_room_keys where code = v_row.code and pid = p_pid) then
    if not public.isle_room_holds(v_row.code, p_pid, p_key) then
      raise exception 'not your seat' using errcode = '42501';
    end if;
    -- Already in; in the lobby a new name is taken.
    if v_row.status = 'lobby' and v_name is not null then
      update public.isle_rooms
      set seats = (select jsonb_agg(case when s ->> 'id' = p_pid then jsonb_set(s, '{name}', to_jsonb(v_name)) else s end order by n)
                   from jsonb_array_elements(seats) with ordinality as t(s, n)),
          updated_at = now()
      where code = v_row.code
      returning * into v_row;
    end if;
    return public.isle_room_view(v_row);
  end if;

  if v_row.status <> 'lobby' then
    raise exception 'already started' using errcode = '55000';
  end if;
  if jsonb_array_length(v_row.seats) >= 4 then
    raise exception 'room full' using errcode = '53400';
  end if;
  if v_name is null then
    raise exception 'name needed' using errcode = '22023';
  end if;

  insert into public.isle_room_keys (code, pid, key_hash) values (v_row.code, p_pid, sha256(convert_to(p_key, 'UTF8')));
  update public.isle_rooms
  set seats = seats || jsonb_build_array(jsonb_build_object('id', p_pid, 'name', v_name)), updated_at = now()
  where code = v_row.code
  returning * into v_row;
  return public.isle_room_view(v_row);
end;
$$;

-- The room as it is, or null when there's no such room.
create or replace function public.get_isle_room(p_code text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select public.isle_room_view(r) from public.isle_rooms r where r.code = upper(p_code);
$$;

-- The host deals: a first game from the lobby, or a new one later. Every
-- person seated has to be at the table. Returns the game's id.
create or replace function public.start_isle_room(p_code text, p_pid text, p_key text, p_state jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
set lock_timeout = '1s'
as $$
declare
  v_row public.isle_rooms;
  v_game uuid := gen_random_uuid();
begin
  perform public.isle_room_check(p_pid, p_key);
  if p_state is null or jsonb_typeof(p_state) <> 'object' or pg_column_size(p_state) > 65536
     or jsonb_typeof(p_state -> 'players') <> 'array' or jsonb_array_length(p_state -> 'players') <> 4 then
    raise exception 'bad state' using errcode = '22023';
  end if;
  select * into v_row from public.isle_rooms where code = upper(p_code) for update;
  if v_row.code is null then
    raise exception 'no room' using errcode = 'P0002';
  end if;
  if v_row.host <> p_pid or not public.isle_room_holds(v_row.code, p_pid, p_key) then
    raise exception 'host only' using errcode = '42501';
  end if;
  if v_row.updated_at > clock_timestamp() - interval '3 seconds' and v_row.status <> 'lobby' then
    raise exception 'too fast' using errcode = '53400';
  end if;
  -- Each person sits at the table as a person; every other seat is a bot.
  if exists (
    select 1 from jsonb_array_elements(v_row.seats) s
    where not exists (
      select 1 from jsonb_array_elements(p_state -> 'players') p
      where p ->> 'id' = s ->> 'id' and (p ->> 'bot')::boolean is false
    )
  ) or exists (
    select 1 from jsonb_array_elements(p_state -> 'players') p
    where (p ->> 'bot')::boolean is not false and coalesce(p ->> 'id', '') not like 'bot:%'
  ) then
    raise exception 'bad seats' using errcode = '22023';
  end if;

  update public.isle_rooms
  set game = v_game, state = p_state, version = coalesce((p_state ->> 'mv')::integer, 0), status = 'playing', updated_at = now()
  where code = v_row.code;
  return v_game;
end;
$$;

-- Saves the room's game if it's further on than what's saved; only someone
-- seated may. Returns its move count.
create or replace function public.save_isle_room(p_code text, p_pid text, p_key text, p_game uuid, p_state jsonb)
returns integer
language plpgsql
security definer
set search_path = public
set lock_timeout = '1s'
as $$
declare
  v_code text := upper(p_code);
  v_mv integer;
  v_status text;
  v_saved integer;
begin
  perform public.isle_room_check(p_pid, p_key);
  if p_state is null or jsonb_typeof(p_state) <> 'object' or pg_column_size(p_state) > 65536 then
    raise exception 'bad state' using errcode = '22023';
  end if;
  begin
    v_mv := (p_state ->> 'mv')::integer;
  exception when others then
    v_mv := null;
  end;
  if v_mv is null or v_mv < 0 then
    raise exception 'bad state' using errcode = '22023';
  end if;
  if not public.isle_room_holds(v_code, p_pid, p_key) then
    raise exception 'not your seat' using errcode = '42501';
  end if;

  -- Saved again too soon: a browser stuck saving in a loop costs next to nothing.
  if exists (
    select 1 from public.isle_rooms
    where code = v_code and updated_at > clock_timestamp() - interval '100 milliseconds'
  ) then
    raise exception 'too fast' using errcode = '53400';
  end if;

  v_status := case when p_state ->> 'phase' = 'over' then 'over' else 'playing' end;
  update public.isle_rooms
  set state = p_state, version = v_mv, status = v_status, updated_at = now()
  where code = v_code and game = p_game and status = 'playing' and version < v_mv
  returning version into v_saved;

  if v_saved is null then
    raise exception 'stale' using errcode = '40001';
  end if;
  return v_saved;
end;
$$;

revoke execute on function public.isle_room_check(text, text) from public, anon, authenticated;
revoke execute on function public.isle_room_name(text) from public, anon, authenticated;
revoke execute on function public.isle_room_holds(text, text, text) from public, anon, authenticated;
revoke execute on function public.isle_room_view(public.isle_rooms) from public, anon, authenticated;

revoke execute on function public.create_isle_room(text, text, text) from public;
revoke execute on function public.join_isle_room(text, text, text, text) from public;
revoke execute on function public.get_isle_room(text) from public;
revoke execute on function public.start_isle_room(text, text, text, jsonb) from public;
revoke execute on function public.save_isle_room(text, text, text, uuid, jsonb) from public;
grant execute on function public.create_isle_room(text, text, text) to anon, authenticated;
grant execute on function public.join_isle_room(text, text, text, text) to anon, authenticated;
grant execute on function public.get_isle_room(text) to anon, authenticated;
grant execute on function public.start_isle_room(text, text, text, jsonb) to anon, authenticated;
grant execute on function public.save_isle_room(text, text, text, uuid, jsonb) to anon, authenticated;

-- Rooms nobody has touched for a week go, once a day.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('isle-rooms-sweep', '17 4 * * *', $job$
      delete from public.isle_rooms where updated_at < now() - interval '7 days';
    $job$);
  end if;
end;
$$;
