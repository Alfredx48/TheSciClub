-- Undoes 20261218110000_off_road_maker_logos.sql. The websites it filled stay.
update public.equipment_makers set logo_path = null
 where logo_path = 'equipment/makers/' || slug || '/logo.webp'
   and slug in ('accessrec', 'action-trackchair', 'aquatrek', 'beachwheels-australia', 'deschamps', 'grit', 'joelette', 'magic-mobility', 'mountain-trike', 'outdoor-extreme-mobility', 'paravan', 'permobil', 'quantum-rehab', 'spartan-wheel-chariots', 'terrainhopper', 'trekinetic', 'vipamat', 'wheeleez', 'whirlwind', 'winncare', 'freedom-trax', 'gofreewheel', 'zoomability');
