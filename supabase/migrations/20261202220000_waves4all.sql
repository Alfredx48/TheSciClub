-- ============================================================================
-- Waves4All Adaptive Surf Club
-- ============================================================================
-- The owner, 2026-12-02: look into waves4all.org and add it as an
-- organization.
--
-- Description and card line from its own pages' visible text, read
-- 2026-12-02 (home, /about, /surfing, /sailing, /contact), summarized and
-- never added to.
--
-- Place, from /contact: "Join us every last Sunday of the Month for our
-- community Surf Session!" at "Oceanside Harbor Beach, North Pacific Street,
-- Oceanside, CA". No street number, so the pin is the beach itself:
-- OpenStreetMap's "Harbor Beach, Oceanside" (33.2050636, -117.3944667). Its
-- lookup of the street alone lands a mile south, downtown; with
-- geocoded_location already its key, the lookup never moves it.
--
-- Logo: the round full-colour badge from its header (the same file it gives
-- as its Home Screen icon). Put in the bucket with
-- `pnpm logos --upload WFA=wfa.png`; until then the badge shows "WFA".
-- ============================================================================

insert into public.organizations
  (short_code, name, city, state, description, summary, tags, can_invite, logo_path, aliases, category)
select 'WFA', 'Waves4All Adaptive Surf Club', 'Oceanside', 'CA',
  'Waves4All is a volunteer nonprofit surf and sailing club in North County San Diego, "dedicated to making the ocean safe and accessible for everyone." It gives adaptive surfers and sailors free sessions to build their skills, with water-support volunteers and adaptive equipment.

- **Community surf session:** monthly at Oceanside Harbor Beach
- **Adaptive sailing:** trips on an adaptive catamaran, under the Coronado Bridge and up the coast
- All abilities and experience levels, from recreational to competitive parasurfing
- Founded in 2017 by a U.S. Navy veteran; veterans, active duty and first responders welcome
- Surfers, sailors and volunteers sign up on its site

[waves4all.org](https://waves4all.org/)',
  'Free adaptive surfing and sailing in North County San Diego',
  array['Water sports', 'Sailing', 'Veterans']::text[], false, 'organizations/wfa.png',
  array['Waves 4 All']::text[], 'outdoor'
 where not exists (select 1 from public.organizations o where lower(o.name) like 'waves4all%')
on conflict (short_code) do nothing;

insert into public.organization_places
  (organization_id, position, label, address, city, state, postal_code, note,
   latitude, longitude, location_precision, geocoded_location)
select o.id, 0, 'Oceanside Harbor Beach', 'North Pacific Street', 'Oceanside', 'CA', null,
       'Community surf session, the last Sunday of every month',
       33.2050636, -117.3944667, 'exact',
       public.geocode_key('North Pacific Street', 'Oceanside', 'CA')
  from public.organizations o
 where o.short_code = 'WFA'
   and not exists (
     select 1 from public.organization_places op where op.organization_id = o.id
   );
