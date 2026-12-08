-- Undo 20261208130000: add public.club_partners back to supabase_realtime.

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'club_partners'
  ) then
    alter publication supabase_realtime add table public.club_partners;
  end if;
end;
$$;
