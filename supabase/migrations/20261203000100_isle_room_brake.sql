-- ============================================================================
-- Isle rooms: an emergency brake.
--
-- Open tabs of a finished room kept saving it hundreds of times a second (the
-- page's save never backed off), the API fell over, and with it everything
-- else (sign-in, chat). Saving rooms is switched off here until pages that
-- back off and give up are out (20261203000200 switches it back on).
-- ============================================================================

revoke execute on function public.save_isle_room(text, text, text, uuid, jsonb) from anon, authenticated;

-- The API takes the change at once.
notify pgrst, 'reload schema';
