-- ============================================================================
-- A member can hide their age (20261222190000)
-- ============================================================================
-- Hid (age hidden) and Shw (shown, the default) are read by Rdr through
-- browse_members: Hid's age comes back null, Shw's whole, and Hid reading
-- themselves still gets their own. home_first_cards' own row carries
-- show_age. Run against a local stack on 2026-12-22:
-- "Hid: null; Shw: 46; own: 46; own row: false".
--
--   docker exec -i supabase_db_thesciclub psql -U postgres -d postgres -At \
--     < supabase/tests/age-hidden-when-chosen.sql
--
-- Ends in an exception, so nothing is kept. Do not point it at the hosted project.
-- ============================================================================

do $$
declare hid text; shw text; own text; own_row text;
begin
  insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, show_age) values
    ('d1d00000-1222-0000-0000-000000000001', 'peer', 'active', 'Rdr', '19991222001', '1980-01-01', 'T1–T6', 'CA', true),
    ('d1d00000-1222-0000-0000-000000000002', 'peer', 'active', 'Hid', '19991222002', '1980-01-01', 'T1–T6', 'CA', false);
  insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state) values
    ('d1d00000-1222-0000-0000-000000000003', 'peer', 'active', 'Shw', '19991222003', '1980-01-01', 'T1–T6', 'CA');

  perform set_config('request.jwt.claims', '{"sub":"d1d00000-1222-0000-0000-000000000001","role":"authenticated"}', true);
  perform set_config('role', 'authenticated', true);
  select coalesce(b.age::text, 'null') into hid from public.browse_members b where b.id = 'd1d00000-1222-0000-0000-000000000002';
  select coalesce(b.age::text, 'null') into shw from public.browse_members b where b.id = 'd1d00000-1222-0000-0000-000000000003';

  perform set_config('request.jwt.claims', '{"sub":"d1d00000-1222-0000-0000-000000000002","role":"authenticated"}', true);
  select coalesce(b.age::text, 'null') into own from public.browse_members b where b.id = 'd1d00000-1222-0000-0000-000000000002';
  select coalesce(public.home_first_cards()->'member'->>'show_age', 'missing') into own_row;

  raise exception 'RESULT Hid: %; Shw: %; own: %; own row: %', hid, shw, own, own_row;
end $$;
