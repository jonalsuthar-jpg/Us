-- ============================================================================
-- Isle rooms: a face for each guest.
--
--   isle_rooms.seats[i].face   one of the portraits guests pick from
--                              (guest-01 .. guest-08, packages/shared/src/isle/faces.ts)
--
-- Rules
--   * create_isle_room and join_isle_room take the face too (optional, so an
--     older page still works). Anything but a known face is left out.
--   * Joining again in the lobby changes the name and face.
-- ============================================================================

-- {"face": ...} for a known guest face, else nothing.
create or replace function public.isle_room_face(p_face text)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select case when p_face ~ '^guest-0[1-8]$' then jsonb_build_object('face', p_face) else '{}'::jsonb end;
$$;

drop function public.create_isle_room(text, text, text);
drop function public.join_isle_room(text, text, text, text);

-- A new room with me in it, as its host. Returns the room.
create or replace function public.create_isle_room(p_name text, p_pid text, p_key text, p_face text default null)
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
      values (v_code, p_pid, jsonb_build_array(jsonb_build_object('id', p_pid, 'name', v_name) || public.isle_room_face(p_face)))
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
create or replace function public.join_isle_room(p_code text, p_name text, p_pid text, p_key text, p_face text default null)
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
    -- Already in; in the lobby a new name and face are taken.
    if v_row.status = 'lobby' and v_name is not null then
      update public.isle_rooms
      set seats = (select jsonb_agg(case when s ->> 'id' = p_pid then (s - 'face') || jsonb_build_object('name', v_name) || public.isle_room_face(p_face) else s end order by n)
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
  set seats = seats || jsonb_build_array(jsonb_build_object('id', p_pid, 'name', v_name) || public.isle_room_face(p_face)), updated_at = now()
  where code = v_row.code
  returning * into v_row;
  return public.isle_room_view(v_row);
end;
$$;

revoke execute on function public.isle_room_face(text) from public, anon, authenticated;
revoke execute on function public.create_isle_room(text, text, text, text) from public;
revoke execute on function public.join_isle_room(text, text, text, text, text) from public;
grant execute on function public.create_isle_room(text, text, text, text) to anon, authenticated;
grant execute on function public.join_isle_room(text, text, text, text, text) to anon, authenticated;
