-- ============================================================================
-- Wandercraft
-- ============================================================================
-- The owner, 2026-12-06: met the person behind wandercraft.eu, which makes
-- exoskeletons for people with spinal cord injury; add it as an organization.
--
-- Description and card line from its own pages' visible text, read
-- 2026-12-06 (home, /about-us, /eve, /atalante, /walk-with-us, the legal
-- notice), summarized and never added to.
--
-- No pin: its site names walk centers in Paris and New York City but gives no
-- US street address, so it is listed like the national organizations
-- (20261021020000), by its US home city. Type: Funding & equipment, where
-- makers sit (organization-categories.ts).
--
-- Logo: the black mark from its own app icon (512 px, looked at in the badge
-- with `pnpm logos --sheet`). Put in the bucket with
-- `pnpm logos --upload WNDR=05-wandercraft.eu.png`; until then the badge shows
-- "WNDR".
-- ============================================================================

insert into public.organizations
  (short_code, name, city, state, description, summary, tags, can_invite, logo_path, aliases, category)
select 'WNDR', 'Wandercraft', 'New York', 'NY',
  'Wandercraft makes self-balancing exoskeletons that let people stand up and walk hands-free. It has offices in Paris and New York.

- **Eve:** a personal exoskeleton for use at home, FDA-cleared for adults with spinal cord injury at any level. It is prescribed by a clinician, used with a trained companion, and starts with a virtual screening and five training sessions
- **Atalante X:** an exoskeleton for rehabilitation clinics, cleared in the US for spinal cord injury (C4–L5), stroke and multiple sclerosis
- **Walk centers:** in Paris and New York City, with more opening across the US, plus partner clinics. A visit can include a consultation, an assessment of whether you are eligible and a trial walk
- Check your eligibility or ask for a demo on its site

[wandercraft.eu](https://www.wandercraft.eu/)',
  'Self-balancing exoskeletons for walking at home and in rehab',
  array['Equipment', 'Recovery']::text[], false, 'organizations/wndr.png',
  array['Wander Craft']::text[], 'funding'
 where not exists (select 1 from public.organizations o where lower(o.name) like 'wandercraft%')
on conflict (short_code) do nothing;
