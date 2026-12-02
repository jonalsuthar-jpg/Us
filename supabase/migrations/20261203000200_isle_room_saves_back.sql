-- ============================================================================
-- Isle rooms: saving back on (see 20261203000100). The pages now back off
-- when a save fails (1 s up to 30 s, then once a minute) and stop for a game
-- that's over or gone, and the old tabs that flooded the server are closed.
-- ============================================================================

grant execute on function public.save_isle_room(text, text, text, uuid, jsonb) to anon, authenticated;

notify pgrst, 'reload schema';
