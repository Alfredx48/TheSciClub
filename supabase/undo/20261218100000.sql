-- Undoes 20261218100000_off_road_wheelchairs.sql.
delete from public.equipment_edits where equipment_id in (select id from public.equipment
  where category_id in ('lever-drive-wheelchair', 'manual-all-terrain-wheelchair',
    'power-all-terrain-wheelchair', 'tracked-wheelchair', 'beach-wheelchair'));
delete from public.equipment where category_id in ('lever-drive-wheelchair', 'manual-all-terrain-wheelchair',
  'power-all-terrain-wheelchair', 'tracked-wheelchair', 'beach-wheelchair');
delete from public.equipment_categories where group_name = 'Off-road wheelchairs';
delete from public.equipment_makers m
 where not exists (select 1 from public.equipment e where e.manufacturer = m.name)
   and m.slug in ('boma', 'gofreewheel', 'grit', 'magic-mobility', 'mountain-trike',
     'outdoor-extreme-mobility', 'outrider', 'paravan', 'permobil', 'quantum-rehab',
     'spartan-wheel-chariots', 'terrainhopper', 'tessier', 'trekinetic', 'whirlwind', 'zoomability',
     'action-trackchair', 'ecorover', 'freedom-trax', 'rocket-mobility', 'tc-mobility', 'tracfab',
     'accessrec', 'aquatrek', 'beachwheels-australia', 'debug-mobility', 'deschamps', 'joelette',
     'ksm-beach-mobility', 'loh-medical', 'tiralo', 'vipamat', 'wheeleez', 'winncare');
update public.equipment_makers set aliases = array_remove(aliases, 'Top End Sports LLC') where slug = 'top-end';