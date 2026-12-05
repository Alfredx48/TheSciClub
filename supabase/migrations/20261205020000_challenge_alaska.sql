-- ============================================================================
-- Challenge Alaska
-- ============================================================================
-- The owner, 2026-12-04: look into Challenge Alaska, an adaptive sports
-- organization in Move United's network, and add it to the club. (Move United
-- itself is already in, as MU.)
--
-- Description and card line from its own pages' visible text, read
-- 2026-12-04 (home, /aboutus, /participate, /mission, /impact), summarized
-- and never added to. The mission is quoted from /mission; the four program
-- areas and "from December to April for all individuals with disabilities"
-- from /participate; "Over 1,000 lessons annually" from /impact; "founded in
-- 1980" and the founder's "2 Gold Medals in para-alpine skiing" from /mission.
-- The site does not mention Move United, so the description does not either.
--
-- Places, from the footer on every page:
--   "ANCHORAGE: 740 Bonanza Avenue Anchorage, AK 99518"
--   "GIRDWOOD: 426 Crystal Mountain Road (Mailing: PO Box 1166) Girdwood,
--    AK 99587", the ski school's ("E: ski@...").
-- Both pins agree between the US Census geocoder and OpenStreetMap to within a
-- few metres: Anchorage 61.1653376, -149.8929312; Girdwood 60.9616975,
-- -149.1068436. With geocoded_location already its key, the lookup never
-- moves them.
--
-- Logo: its primary colour logo, the 250x200 copy of the one in its footer
-- (the touch icon is the same image, smaller). Put in the bucket with
-- `pnpm logos --upload CAK=cak.png`; until then the badge shows "CAK".
-- ============================================================================

insert into public.organizations
  (short_code, name, city, state, description, summary, tags, can_invite, logo_path, aliases, category)
select 'CAK', 'Challenge Alaska', 'Anchorage', 'AK',
  'Challenge Alaska is a nonprofit that "improves the lives of people with disabilities, their families, and the community through adaptive sports, therapeutic recreation, and education." It runs programs across Alaska from Anchorage, and a ski school in Girdwood.

- **Para Sport:** for people with physical disabilities, including sled hockey, wheelchair basketball, lacrosse and tennis, mountain biking, para cycling, adaptive climbing and cross country skiing
- **Adaptive Ski & Snowboard School:** in Girdwood, December to April, over 1,000 lessons a year
- **Warrior programs:** hockey, skiing, cycling and biathlon for veterans with disabilities
- **Raven programs:** for people with intellectual disabilities

Founded in 1980 by a two-time Paralympic gold medalist in para-alpine skiing.

[challengealaska.org](https://www.challengealaska.org/)',
  'Adaptive sports year-round and an adaptive ski school in Girdwood',
  array['Adaptive sport', 'Winter sports', 'Veterans']::text[], false, 'organizations/cak.png',
  '{}'::text[], 'multi_sport'
 where not exists (select 1 from public.organizations o where lower(o.name) = 'challenge alaska')
on conflict (short_code) do nothing;

insert into public.organization_places
  (organization_id, position, label, address, city, state, postal_code, note,
   latitude, longitude, location_precision, geocoded_location)
select o.id, p.position, p.label, p.address, p.city, 'AK', p.postal_code, p.note,
       p.latitude, p.longitude, 'exact',
       public.geocode_key(p.address, p.city, 'AK')
  from public.organizations o
 cross join (values
   (0, 'Anchorage office', '740 Bonanza Avenue', 'Anchorage', '99518', null::text,
    61.1653376, -149.8929312),
   (1, 'Adaptive Ski & Snowboard School', '426 Crystal Mountain Road', 'Girdwood', '99587',
    'December to April', 60.9616975, -149.1068436)
 ) as p(position, label, address, city, postal_code, note, latitude, longitude)
 where o.short_code = 'CAK'
   and not exists (
     select 1 from public.organization_places op where op.organization_id = o.id
   );
