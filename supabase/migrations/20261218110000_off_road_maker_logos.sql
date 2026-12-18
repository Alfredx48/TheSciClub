-- ============================================================================
-- Logos and websites for the off-road wheelchair makers (2026-12-18)
-- ============================================================================
-- The owner asked for the off-road wheelchair makers' logos, as the handcycle
-- makers have (20261217180000). 23 of the 34 have one, each taken from the
-- maker's own site and drawn on a 400px square; the files are uploaded to the
-- photos bucket separately, at equipment/makers/<slug>/logo.webp. Their
-- websites are filled in where the maker had none.
-- ============================================================================

update public.equipment_makers m
   set logo_path = 'equipment/makers/' || m.slug || '/logo.webp', updated_at = now()
  where m.logo_path is null and m.slug in ('accessrec', 'action-trackchair', 'aquatrek', 'beachwheels-australia', 'deschamps', 'grit', 'joelette', 'magic-mobility', 'mountain-trike', 'outdoor-extreme-mobility', 'paravan', 'permobil', 'quantum-rehab', 'spartan-wheel-chariots', 'terrainhopper', 'trekinetic', 'vipamat', 'wheeleez', 'whirlwind', 'winncare', 'freedom-trax', 'gofreewheel', 'zoomability');

update public.equipment_makers m
   set website = v.website, updated_at = now()
  from (values
    ('accessrec', 'https://www.accessrec.com'),
    ('action-trackchair', 'https://thetrackchair.com'),
    ('aquatrek', 'https://www.aquatrek2.com'),
    ('beachwheels-australia', 'https://beachwheelsaustralia.com'),
    ('deschamps', 'https://deschamps-group.com'),
    ('ecorover', 'https://ecoroverchairs.com'),
    ('freedom-trax', 'https://freedomtrax.com'),
    ('gofreewheel', 'https://www.gofreewheel.com'),
    ('grit', 'https://www.gogrit.us'),
    ('joelette', 'https://www.joeletteandco.com'),
    ('ksm-beach-mobility', 'https://www.ksmbeachmobilitychairs.com.au'),
    ('loh-medical', 'https://lohmedical.com'),
    ('magic-mobility', 'https://www.magicmobility.com.au'),
    ('mountain-trike', 'https://www.mountaintrike.com'),
    ('outdoor-extreme-mobility', 'https://outdoorextrememobility.com'),
    ('paravan', 'https://www.paravan.com'),
    ('permobil', 'https://www.permobil.com'),
    ('quantum-rehab', 'https://www.quantumrehab.com'),
    ('rocket-mobility', 'https://rocketmobility.com'),
    ('spartan-wheel-chariots', 'https://www.spartanwheelchariots.com'),
    ('tc-mobility', 'https://www.tankchair.com'),
    ('terrainhopper', 'https://terrainhopper.com'),
    ('tracfab', 'https://tracfab.com'),
    ('trekinetic', 'https://trekinetic.com'),
    ('vipamat', 'https://www.vipamat.com'),
    ('wheeleez', 'https://wheeleez.com'),
    ('whirlwind', 'https://whirlwindwheelchair.org'),
    ('winncare', 'https://www.winncare.fr'),
    ('zoomability', 'https://www.zoomability.com')
  ) as v(slug, website)
 where m.slug = v.slug and coalesce(m.website, '') = '';
