-- Undoes 20261217170000_handcycle_styles.sql: the four kinds come back and each
-- product returns to the kind it had, read from the version the migration kept.
insert into public.equipment_categories (id, name, group_name, description, position) values
  ('road-handcycle', 'Road and recreational handcycles', 'Handcycles', 'Freestanding handcycles for paths and roads, for fitness and getting about.', 1),
  ('off-road-handcycle', 'Off-road handcycles', 'Handcycles', 'Adaptive mountain bikes and all-terrain handcycles for trails, gravel and dirt.', 2),
  ('racing-handcycle', 'Racing handcycles', 'Handcycles', 'Low, light recumbent handcycles built for speed and competition.', 3)
on conflict (id) do nothing;

update public.equipment e
   set category_id = k.before ->> 'category_id'
  from (select distinct on (equipment_id) equipment_id, before
          from public.equipment_edits
         where changed = '{category_id}' and edited_by is null
           and before ->> 'category_id' in ('road-handcycle', 'off-road-handcycle', 'racing-handcycle')
         order by equipment_id, edited_at desc) k
 where k.equipment_id = e.id;

update public.equipment set category_id = 'road-handcycle'
 where category_id in ('delta-gravel', 'delta-recreational', 'tadpole');
update public.equipment set category_id = 'racing-handcycle' where category_id = 'delta-road';
update public.equipment set category_id = 'off-road-handcycle'
 where category_id in ('delta-off-road', 'prone', 'a-atv');

update public.equipment_categories
   set name = 'Attachable handcycles',
       description = 'A front unit that clips onto your everyday wheelchair, by arm power, a motor or both.',
       position = 0
 where id = 'attachable-handcycle';

delete from public.equipment_categories
 where id in ('delta-gravel', 'delta-road', 'delta-off-road', 'delta-recreational', 'tadpole', 'prone', 'a-atv');

alter table public.equipment_categories drop column pros, drop column cons;
