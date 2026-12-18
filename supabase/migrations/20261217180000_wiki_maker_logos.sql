-- ============================================================================
-- The wiki's makers have logos (2026-12-17)
-- ============================================================================
-- Each maker can have a logo, kept by the club in the photos bucket at
-- equipment/makers/<slug>/<file> like the products' pictures, so a reader's
-- phone never contacts the maker's site. Shown on the Manufacturers list and
-- the maker's page; an editor adds or changes one from the maker's Edit page.
--
-- 28 of the 35 handcycle makers' logos were taken from their own sites and
-- drawn on a 400px square (navy behind a white logo). The files go into each
-- project's bucket with the release; a maker whose file is missing shows a
-- product's picture instead, as one without a logo does.
--
-- Also the makers' own sites, found since 20261217160000, where none was known.
-- ============================================================================

alter table public.equipment_makers
  add column logo_path text
    check (logo_path is null or logo_path ~ '^equipment/makers/[a-z0-9-]+/[A-Za-z0-9._-]+$');

comment on column public.equipment_makers.logo_path is
  'The club''s copy of the maker''s logo, in the photos bucket; null when there is none.';

update public.equipment_makers
   set logo_path = 'equipment/makers/' || slug || '/logo.webp'
 where slug in (
   'batec-mobility', 'bowhead', 'decathlon', 'exotek', 'freedom-concepts', 'freedom-ryder',
   'handbikegarage', 'hase-bikes', 'hp-velotechnik', 'maddiline', 'orange-bikes', 'orthotec',
   'pacific-cycles', 'praschberger', 'pro-activ', 'reactive-adaptations', 'reset', 'rio-mobility',
   'sport-on', 'stricker', 'sun-bicycles', 'sunrise-medical', 'ti-trikes', 'tiarrow', 'top-end',
   'triride', 'utah-trikes', 'varna-cycles'
 );

update public.equipment_makers m
   set website = w.website
  from (values
    ('decathlon', 'https://www.decathlon.com'),
    ('hase-bikes', 'https://www.hasebikes.com'),
    ('hp-velotechnik', 'https://www.hpvelotechnik.com'),
    ('lasher-sport', 'http://www.lashersport.com'),
    ('orthotec', 'https://www.paraplegie.ch/orthotec/en/'),
    ('pro-activ', 'https://www.proactiv-gmbh.de'),
    ('sport-on', 'https://sport-on.com'),
    ('sun-bicycles', 'https://sun.bike'),
    ('sunrise-medical', 'https://www.sunrisemedical.com'),
    ('ti-trikes', 'https://www.ti-trikes.com'),
    ('tiarrow', 'https://tiarrow.se'),
    ('top-end', 'https://topendsportsllc.com')
  ) as w (slug, website)
 where m.slug = w.slug and m.website = '';

-- An editor uploads a maker's logo as a product's picture: equipment/makers/<slug>/<file>.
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
  return public.can_edit_equipment()
    and coalesce(parts[1], '') = 'equipment'
    and (
      (cardinality(parts) = 2 and parts[2] ~ '^EQ-[0-9]{3,}$')
      or (cardinality(parts) = 3 and parts[2] = 'makers' and parts[3] ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
    );
end;
$$;

-- equipment_maker_save as 20261217160000 had it, taking logo_path too.
create or replace function public.equipment_maker_save(p_slug text, p_fields jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  was public.equipment_makers;
  into_maker public.equipment_makers;
  new_name text;
  unknown text[];
begin
  if not public.can_edit_equipment() then
    raise exception 'Only administrators, org admins and mentors can change the equipment wiki.'
      using errcode = '42501';
  end if;
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'Nothing to save.' using errcode = '22023';
  end if;
  select array_agg(k) into unknown
    from jsonb_object_keys(p_fields) k
   where k <> all (array['name', 'website', 'country', 'about', 'logo_path']);
  if unknown is not null then
    raise exception 'Not a field of a maker: %', array_to_string(unknown, ', ')
      using errcode = '22023';
  end if;
  select * into was from public.equipment_makers where slug = p_slug for update;
  if not found then
    raise exception 'That maker is gone.' using errcode = 'P0002';
  end if;

  new_name := btrim(coalesce(p_fields ->> 'name', was.name));
  if new_name = '' then
    raise exception 'A maker needs a name.' using errcode = '22023';
  end if;

  select * into into_maker
    from public.equipment_makers
   where slug <> was.slug
     and (lower(name) = lower(new_name)
          or lower(new_name) = any (select lower(a) from unnest(aliases) a))
   limit 1;

  if found then
    -- A merge: the products move, with a version each, and this maker goes.
    insert into public.equipment_edits (equipment_id, before, changed, edited_by)
    select e.id, to_jsonb(e), '{manufacturer}', auth.uid()
      from public.equipment e where e.manufacturer = was.name;
    update public.equipment
       set manufacturer = into_maker.name, updated_at = now(), updated_by = auth.uid()
     where manufacturer = was.name;
    update public.equipment_makers
       set aliases = (select coalesce(array_agg(distinct a), '{}') from unnest(
             aliases || was.aliases || array[was.name]) a where lower(a) <> lower(into_maker.name)),
           website = case when website = '' then was.website else website end,
           country = case when country = '' then was.country else country end,
           about = case when about = '' then was.about else about end,
           logo_path = coalesce(logo_path, was.logo_path),
           updated_at = now(),
           updated_by = auth.uid()
     where slug = into_maker.slug;
    delete from public.equipment_makers where slug = was.slug;
    return into_maker.slug;
  end if;

  if new_name <> was.name then
    insert into public.equipment_edits (equipment_id, before, changed, edited_by)
    select e.id, to_jsonb(e), '{manufacturer}', auth.uid()
      from public.equipment e where e.manufacturer = was.name;
  end if;

  -- A rename follows into the products through the foreign key.
  update public.equipment_makers
     set name = new_name,
         aliases = case
           when new_name <> was.name and lower(new_name) <> lower(was.name)
             then (select coalesce(array_agg(distinct a), '{}') from unnest(aliases || array[was.name]) a
                    where lower(a) <> lower(new_name))
           else aliases
         end,
         website = case when p_fields ? 'website' then btrim(coalesce(p_fields ->> 'website', '')) else website end,
         country = case when p_fields ? 'country' then btrim(coalesce(p_fields ->> 'country', '')) else country end,
         about = case when p_fields ? 'about' then btrim(coalesce(p_fields ->> 'about', '')) else about end,
         logo_path = case when p_fields ? 'logo_path' then nullif(p_fields ->> 'logo_path', '') else logo_path end,
         updated_at = now(),
         updated_by = auth.uid()
   where slug = was.slug;
  return was.slug;
end;
$$;
