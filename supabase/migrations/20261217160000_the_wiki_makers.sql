-- ============================================================================
-- The equipment wiki's makers (2026-12-17)
-- ============================================================================
-- Each maker gets a page of its own in the wiki: its name, website, country, a
-- few words about it, and every product it makes, whatever the kind of
-- equipment. A product's page links to its maker's page.
--
-- Makers belong to the wiki, not to organizations: organizations are clubs
-- that members join, and a company is not one (the owner, 2026-12-17).
--
-- A product's manufacturer stays the text it was, so its history, the
-- suggestions and the sorting are unchanged; what is new is that the text
-- must be a maker's name (a foreign key that follows a rename). Saving a
-- product with a maker not yet listed adds the maker; saving it with another
-- spelling of a listed maker ("Pro Activ" for "PRO ACTIV", or an old name
-- kept in aliases) uses the listed one, so a restored old version does not
-- bring a spelling back.
--
-- The research sheet spelled 35 handcycle makers 40 ways; they are merged
-- here, each product whose maker's name changes keeping a version in its
-- history. Websites are only those that are the maker's own, and countries
-- only those the research was sure of; editors fill in the rest.
-- ============================================================================

create table public.equipment_makers (
  -- In the address: /chat/wiki/m/stricker-handbikes. Kept when it is renamed.
  slug text primary key check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 80),
  name text not null unique check (length(btrim(name)) between 1 and 120),
  -- Other names it has gone by, matched when a product is saved.
  aliases text[] not null default '{}',
  website text not null default '' check (website = '' or (website ~ '^https?://\S+$' and length(website) <= 300)),
  country text not null default '' check (length(country) <= 80),
  about text not null default '' check (length(about) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null
);

create unique index equipment_makers_name_ci on public.equipment_makers (lower(name));

comment on table public.equipment_makers is
  'The equipment wiki''s makers, one page each. Members read them; editors change them through equipment_maker_save. A product''s manufacturer is a maker''s name.';

alter table public.equipment_makers enable row level security;

create policy "a member reads the equipment makers"
  on public.equipment_makers for select
  to authenticated
  using (public.is_member());

revoke all on public.equipment_makers from public, anon, authenticated;
grant select on public.equipment_makers to authenticated;

-- ------------------------------------------------------------------- slugs --
/** A free address for a maker's name: "Hase Bikes" is hase-bikes, then hase-bikes-2. */
create function public.equipment_maker_slug(p_name text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  base text := left(btrim(regexp_replace(lower(p_name), '[^a-z0-9]+', '-', 'g'), '-'), 70);
  candidate text;
  n int := 1;
begin
  base := btrim(base, '-');
  if base = '' then base := 'maker'; end if;
  candidate := base;
  while exists (select 1 from public.equipment_makers where slug = candidate) loop
    n := n + 1;
    candidate := base || '-' || n;
  end loop;
  return candidate;
end;
$$;

revoke all on function public.equipment_maker_slug(text) from public, anon, authenticated;

-- ------------------------------------------------------------ the 35 makers --
insert into public.equipment_makers (slug, name, website, country, about, aliases) values
  ('batec-mobility', 'BATEC Mobility', 'https://batec-mobility.com', 'Spain', '', '{}'),
  ('bowhead', 'Bowhead', 'https://bowheadcorp.com', 'Canada', '', '{"Bowhead Corp"}'),
  ('carbonbike', 'Carbonbike', '', '', '', '{}'),
  ('chc', 'CHC', '', 'Taiwan', 'Made with Gomier Manufacturing.', '{"CHC (with Gomier Manufacturing)"}'),
  ('decathlon', 'Decathlon', '', 'France', 'Its adapted sports range.', '{"Decathlon (Adapted Sports)"}'),
  ('exotek', 'Exotek', 'https://exotek.no', 'Norway', '', '{}'),
  ('freedom-concepts', 'Freedom Concepts', 'https://freedomconcepts.com', 'Canada', '', '{}'),
  ('freedom-ryder', 'Freedom Ryder', 'https://freedomryder.com', 'USA', '', '{}'),
  ('greenspeed', 'Greenspeed', '', 'Australia', '', '{}'),
  ('handbikegarage', 'HandBikeGarage.it', 'https://handbikegarage.it', 'Italy', '', '{"HandBikeGarage.it (Handbike Garage di A. Villani)"}'),
  ('hase-bikes', 'Hase Bikes', '', 'Germany', '', '{}'),
  ('hp-velotechnik', 'HP Velotechnik', '', 'Germany', '', '{}'),
  ('jetbike', 'Jetbike', '', '', '', '{}'),
  ('lasher-sport', 'Lasher Sport', '', 'USA', '', '{}'),
  ('maddiline', 'Maddiline', 'https://maddiline.com', 'Italy', '', '{}'),
  ('oracing', 'Oracing', '', '', '', '{}'),
  ('orange-bikes', 'Orange Bikes', 'https://orangebikes.com', 'UK', '', '{}'),
  ('orthotec', 'Orthotec', '', 'Switzerland', 'Part of the Swiss Paraplegic Group.', '{"Orthotec (Swiss Paraplegic Group)"}'),
  ('pacific-cycles', 'Pacific Cycles', 'https://adaptive.pacific-cycles.com', 'Taiwan', '', '{}'),
  ('praschberger', 'Praschberger', 'https://praschberger.com', 'Austria', '', '{"Praschberger (Alois Praschberger Rolltechnik & Sport GmbH)"}'),
  ('pro-activ', 'PRO ACTIV Reha-Technik', '', 'Germany', '', '{}'),
  ('quadrix', 'Quadrix', 'https://quadrix-team.com', 'France', 'Made by Mont Blanc Mobility.', '{"Quadrix (Mont Blanc Mobility)"}'),
  ('reactive-adaptations', 'ReActive Adaptations', 'https://reactiveadaptations.com', 'USA', '', '{}'),
  ('reset', 'Reset Adaptive Mountain Bike Solutions', 'https://resetbike.at', 'Austria', '', '{}'),
  ('rio-mobility', 'Rio Mobility', 'https://riomobility.com', 'USA', '', '{}'),
  ('sport-on', 'Sport-On', '', 'Poland', '', '{}'),
  ('stricker', 'Stricker Handbikes', 'https://stricker-handbikes.de', 'Germany', 'R&E Stricker Reha-Entwicklungen GmbH.', '{"Stricker Handbikes (R&E Stricker Reha-Entwicklungen GmbH)","Stricker (R & E Stricker Reha-Entwicklungen GmbH)"}'),
  ('sun-bicycles', 'Sun Bicycles', '', 'USA', '', '{}'),
  ('sunrise-medical', 'Sunrise Medical', '', '', 'Its brands include Quickie, Empulse, RGK and Sopur.', '{"Sunrise Medical (Quickie / Empulse)","Sunrise Medical (Quickie / RGK / Sopur)"}'),
  ('ti-trikes', 'Ti-Trikes', '', 'USA', '', '{}'),
  ('tiarrow', 'TiArrow', '', '', '', '{}'),
  ('top-end', 'Top End', '', 'USA', 'Top End Sports LLC, formerly Invacare Top End.', '{"Top End (Top End Sports LLC; formerly Invacare Top End)"}'),
  ('triride', 'Triride', 'https://trirideitalia.com', 'Italy', '', '{}'),
  ('utah-trikes', 'Utah Trikes', 'https://utahtrikes.com', 'USA', '', '{}'),
  ('varna-cycles', 'Varna Cycles', 'https://varnacycles.com', 'Canada', 'Varna Innovation & Research.', '{"Varna Cycles (Varna Innovation & Research)"}');

/** The listed maker a name means, by its name or an alias, case aside; null if none. */
create function public.equipment_maker_named(p_name text)
returns text
language sql
stable
set search_path = ''
as $$
  select m.name
    from public.equipment_makers m
   where lower(m.name) = lower(btrim(p_name))
      or lower(btrim(p_name)) = any (select lower(a) from unnest(m.aliases) a)
   order by lower(m.name) = lower(btrim(p_name)) desc, m.name
   limit 1;
$$;

revoke all on function public.equipment_maker_named(text) from public, anon, authenticated;

-- Every product's maker as listed, each change kept as a version.
insert into public.equipment_edits (equipment_id, before, changed, edited_by)
select e.id, to_jsonb(e), '{manufacturer}', null
  from public.equipment e
 where public.equipment_maker_named(e.manufacturer) is distinct from e.manufacturer;

-- Any maker of products added since the list above was written is listed too.
insert into public.equipment_makers (slug, name)
select public.equipment_maker_slug(m), m
  from (select distinct btrim(manufacturer) m from public.equipment
         where public.equipment_maker_named(manufacturer) is null) n;

update public.equipment e
   set manufacturer = public.equipment_maker_named(e.manufacturer)
 where public.equipment_maker_named(e.manufacturer) is distinct from e.manufacturer;

alter table public.equipment
  add constraint equipment_manufacturer_is_a_maker
  foreign key (manufacturer) references public.equipment_makers (name) on update cascade;

create index equipment_manufacturer_idx on public.equipment (manufacturer);

-- ----------------------------------------------- a product names its maker --
/**
 * Before a product is saved: its maker as listed, by name or alias, or a new
 * maker when there is none, so the foreign key never refuses an editor.
 */
create function public.equipment_takes_a_listed_maker()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  listed text;
begin
  if btrim(coalesce(new.manufacturer, '')) = '' then
    return new; -- The product's own check says what is missing.
  end if;
  listed := public.equipment_maker_named(new.manufacturer);
  if listed is null then
    listed := btrim(new.manufacturer);
    insert into public.equipment_makers (slug, name, updated_by)
    values (public.equipment_maker_slug(listed), listed, auth.uid());
  end if;
  new.manufacturer := listed;
  return new;
end;
$$;

revoke all on function public.equipment_takes_a_listed_maker() from public, anon, authenticated;

create trigger equipment_takes_a_listed_maker
  before insert or update of manufacturer on public.equipment
  for each row execute function public.equipment_takes_a_listed_maker();

-- ------------------------------------------------------- changing a maker --
/**
 * An editor changes a maker: p_fields holds any of name, website, country and
 * about. A new name that is another listed maker's merges the two: its
 * products move to that maker and this one goes. Each product whose maker's
 * name changes keeps a version in its history. Returns the maker's slug.
 */
create function public.equipment_maker_save(p_slug text, p_fields jsonb)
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
   where k <> all (array['name', 'website', 'country', 'about']);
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
         updated_at = now(),
         updated_by = auth.uid()
   where slug = was.slug;
  return was.slug;
end;
$$;

comment on function public.equipment_maker_save(text, jsonb) is
  'Changes an equipment wiki maker, or merges it into another of the name given. Administrators, org admins and mentors only.';

revoke all on function public.equipment_maker_save(text, jsonb) from public, anon;
grant execute on function public.equipment_maker_save(text, jsonb) to authenticated;
