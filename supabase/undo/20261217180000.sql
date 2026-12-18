-- Undoes 20261217180000_wiki_maker_logos.sql. The websites it filled in stay;
-- the logo files stay in the bucket until removed there.
create or replace function public.equipment_photo_is_writable(object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  parts text[] := storage.foldername(object_name);
begin
  return coalesce(cardinality(parts), 0) = 2
    and parts[1] = 'equipment'
    and parts[2] ~ '^EQ-[0-9]{3,}$'
    and public.can_edit_equipment();
end;
$$;

-- Rerun 20261217160000's equipment_maker_save after this, then:
alter table public.equipment_makers drop column logo_path;
