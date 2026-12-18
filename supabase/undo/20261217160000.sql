-- Undoes 20261217160000_the_wiki_makers.sql.
-- The products keep the makers' names as merged; each product's history still
-- holds the spelling it had before, and an editor can put it back from there.
drop trigger if exists equipment_takes_a_listed_maker on public.equipment;
drop function if exists public.equipment_takes_a_listed_maker();
drop function if exists public.equipment_maker_save(text, jsonb);
alter table public.equipment drop constraint if exists equipment_manufacturer_is_a_maker;
drop index if exists public.equipment_manufacturer_idx;
drop function if exists public.equipment_maker_named(text);
drop function if exists public.equipment_maker_slug(text);
drop table if exists public.equipment_makers;
