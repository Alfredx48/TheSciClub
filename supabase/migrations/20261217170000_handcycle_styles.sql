-- ============================================================================
-- Handcycles by style (2026-12-17)
-- ============================================================================
-- The four kinds of handcycle the research sheet used (attachable, road and
-- recreational, off-road, racing) give way to the eight styles of the club's
-- earlier handcycle guide: delta gravel, delta road, delta off-road, delta
-- recreational, tadpole, prone, A-ATV and attachable (the owner, 2026-12-17).
-- A style says how a handcycle is built, which is what decides where it can go
-- and who can ride it, so each one's page says what it is, then its pros and
-- cons, then its products.
--
-- The guide named about forty of these products under a style, and they go
-- where it put them. The rest go by the sheet's description of each: two
-- wheels at the front is a tadpole, kneeling is prone, no crank is an A-ATV,
-- and a delta goes by its suspension and how high it sits. Each product that
-- moves keeps a version in its history, so an editor can see and undo it.
-- ============================================================================

alter table public.equipment_categories
  add column pros text[] not null default '{}',
  add column cons text[] not null default '{}';

comment on column public.equipment_categories.pros is 'What is good about this kind, one point each, shown on its page.';
comment on column public.equipment_categories.cons is 'What is not, one point each.';

insert into public.equipment_categories (id, name, group_name, description, position, pros, cons) values
  ('delta-gravel', 'Delta gravel', 'Handcycles',
   'The classic handcycle: two wheels at the back, one at the front. Sits more upright than a road handcycle, on mountain-bike tyres, without suspension. A good first handcycle, and with e-assist the most comfortable ride on the road.',
   1,
   '{"A low centre of gravity keeps it steady in turns","More room to swing a leg over the crank","A simpler drivetrain, which may be more reliable","More comfortable than a tadpole"}',
   '{"A wide turning circle","Less ground clearance than an off-road handcycle","The front wheel can spin when climbing on gravel"}'),
  ('delta-road', 'Delta road', 'Handcycles',
   'Two wheels at the back, one at the front, low to the ground with the rider lying almost flat. Built light, for speed and racing.',
   2,
   '{"A low centre of gravity keeps it steady in turns","Low wind resistance, so you go faster","Usually light, which helps when lifting it into a car"}',
   '{"Hard for drivers to see, sitting so low","Almost no ground clearance","The front wheel can spin when climbing on gravel"}'),
  ('delta-off-road', 'Delta off-road', 'Handcycles',
   'A delta with suspension, which soaks up bumps for a much smoother ride on rough ground.',
   3,
   '{"Goes off-road","Suspension smooths out potholes on the road too"}',
   '{"Front-wheel drive can lose grip on steep climbs","A wide turning circle rules out many trails"}'),
  ('delta-recreational', 'Delta recreational', 'Handcycles',
   'A delta that sits much higher, level with a wheelchair seat, for an easy transfer.',
   4,
   '{"Easy to transfer in and out of","Usually simpler","Costs less"}',
   '{"Not made for long, hard rides","Can tip in a turn taken too fast"}'),
  ('tadpole', 'Tadpole', 'Handcycles',
   'Two wheels at the front and the drive wheel at the back, for better grip and a tighter turning circle. Most are built for trails.',
   5,
   '{"A tight turning circle","Rear-wheel drive grips better on climbs","A high seat makes transfers easier, though lifting a leg over the crank can be hard"}',
   '{"A high centre of gravity, so it can tip","A fairly complicated drivetrain"}'),
  ('prone', 'Prone', 'Handcycles',
   'You kneel, facing down, with handlebars as on a bike. The most capable on steep descents and over rock gardens.',
   6,
   '{"Good for descending, with handlebars like a regular bike","You can use your arms to balance off rocks"}',
   '{"Harder to transfer into","Harder to pedal and steer","Less comfortable"}'),
  ('a-atv', 'A-ATV', 'Handcycles',
   'An adaptive all-terrain vehicle: no crank, but it goes on off-road trails, often where most handcycles cannot.',
   7,
   '{"Gets you to places you never thought you could go"}',
   '{"Less of a workout","Less of a challenge"}');

update public.equipment_categories
   set name = 'Attachable',
       description = 'A third wheel that clamps onto your own wheelchair, by arm power, a motor or both.',
       position = 8,
       pros = '{"No transfer","Easier to store","Your wheelchair comes with you"}',
       cons = '{"Usually poor grip on climbs","You are more tippy in your wheelchair"}'
 where id = 'attachable-handcycle';

-- Every product not attachable, by style.
create temporary table handcycle_style (id text primary key, style text not null) on commit drop;
insert into handcycle_style (id, style) values
  -- Delta gravel
  ('EQ-209', 'delta-gravel'), ('EQ-210', 'delta-gravel'), ('EQ-211', 'delta-gravel'),
  ('EQ-214', 'delta-gravel'), ('EQ-216', 'delta-gravel'), ('EQ-239', 'delta-gravel'),
  ('EQ-240', 'delta-gravel'), ('EQ-262', 'delta-gravel'), ('EQ-266', 'delta-gravel'),
  ('EQ-267', 'delta-gravel'), ('EQ-268', 'delta-gravel'), ('EQ-273', 'delta-gravel'),
  ('EQ-274', 'delta-gravel'), ('EQ-279', 'delta-gravel'), ('EQ-280', 'delta-gravel'),
  ('EQ-281', 'delta-gravel'), ('EQ-284', 'delta-gravel'),
  -- Delta road
  ('EQ-241', 'delta-road'), ('EQ-242', 'delta-road'), ('EQ-243', 'delta-road'),
  ('EQ-244', 'delta-road'), ('EQ-245', 'delta-road'), ('EQ-246', 'delta-road'),
  ('EQ-247', 'delta-road'), ('EQ-248', 'delta-road'), ('EQ-249', 'delta-road'),
  ('EQ-250', 'delta-road'), ('EQ-251', 'delta-road'), ('EQ-252', 'delta-road'),
  ('EQ-253', 'delta-road'), ('EQ-254', 'delta-road'), ('EQ-255', 'delta-road'),
  ('EQ-256', 'delta-road'), ('EQ-261', 'delta-road'), ('EQ-269', 'delta-road'),
  ('EQ-272', 'delta-road'), ('EQ-277', 'delta-road'), ('EQ-287', 'delta-road'),
  -- Delta off-road
  ('EQ-203', 'delta-off-road'), ('EQ-204', 'delta-off-road'), ('EQ-207', 'delta-off-road'),
  ('EQ-208', 'delta-off-road'), ('EQ-212', 'delta-off-road'), ('EQ-213', 'delta-off-road'),
  ('EQ-215', 'delta-off-road'), ('EQ-217', 'delta-off-road'), ('EQ-221', 'delta-off-road'),
  ('EQ-222', 'delta-off-road'), ('EQ-232', 'delta-off-road'),
  -- Delta recreational
  ('EQ-257', 'delta-recreational'), ('EQ-258', 'delta-recreational'), ('EQ-259', 'delta-recreational'),
  ('EQ-260', 'delta-recreational'), ('EQ-264', 'delta-recreational'), ('EQ-270', 'delta-recreational'),
  ('EQ-271', 'delta-recreational'), ('EQ-275', 'delta-recreational'), ('EQ-276', 'delta-recreational'),
  ('EQ-282', 'delta-recreational'), ('EQ-283', 'delta-recreational'), ('EQ-285', 'delta-recreational'),
  ('EQ-286', 'delta-recreational'), ('EQ-288', 'delta-recreational'),
  -- Tadpole
  ('EQ-205', 'tadpole'), ('EQ-219', 'tadpole'), ('EQ-220', 'tadpole'), ('EQ-223', 'tadpole'),
  ('EQ-228', 'tadpole'), ('EQ-229', 'tadpole'), ('EQ-230', 'tadpole'), ('EQ-236', 'tadpole'),
  ('EQ-237', 'tadpole'), ('EQ-238', 'tadpole'), ('EQ-263', 'tadpole'), ('EQ-265', 'tadpole'),
  ('EQ-278', 'tadpole'),
  -- Prone
  ('EQ-226', 'prone'), ('EQ-227', 'prone'), ('EQ-233', 'prone'), ('EQ-234', 'prone'),
  ('EQ-235', 'prone'),
  -- A-ATV
  ('EQ-202', 'a-atv'), ('EQ-206', 'a-atv'), ('EQ-218', 'a-atv'), ('EQ-224', 'a-atv'),
  ('EQ-225', 'a-atv'), ('EQ-231', 'a-atv');

insert into public.equipment_edits (equipment_id, before, changed, edited_by)
select e.id, to_jsonb(e), '{category_id}', null
  from public.equipment e
  join handcycle_style s on s.id = e.id
 where e.category_id <> s.style;

update public.equipment e
   set category_id = s.style
  from handcycle_style s
 where s.id = e.id and e.category_id <> s.style;

-- A product added since this list was written, and so not in it, goes by its
-- old kind's nearest style, for an editor to check.
update public.equipment set category_id = 'delta-road' where category_id = 'racing-handcycle';
update public.equipment set category_id = 'delta-off-road' where category_id = 'off-road-handcycle';
update public.equipment set category_id = 'delta-gravel' where category_id = 'road-handcycle';

delete from public.equipment_categories
 where id in ('racing-handcycle', 'road-handcycle', 'off-road-handcycle');
