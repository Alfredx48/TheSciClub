-- ============================================================================
-- Drop unused club_partners from supabase_realtime
-- ============================================================================
-- 20261125160000 added public.club_partners to supabase_realtime so Me could
-- listen for staff changes live. No code on main, staging, or tests subscribes
-- to club_partners anymore (only a unit test mock in realtime.test.ts), so
-- keeping it in the publication creates unnecessary WAL replication metadata.
--
-- Undo: supabase/undo/20261208130000.sql.
-- ============================================================================

do $$
begin
  if exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'club_partners'
  ) then
    alter publication supabase_realtime drop table public.club_partners;
  end if;
end;
$$;
