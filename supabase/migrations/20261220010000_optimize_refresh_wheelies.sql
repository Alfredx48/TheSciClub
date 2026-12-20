-- Avoid converting the entire member row to JSON for each points calculation.
-- Use the same helper for History, the nightly refresh and profile changes.
-- Undo with supabase/undo/20261220010000.sql.
create or replace function private.wheelie_parts_filled(m public.members)
returns text[]
language sql
stable
set search_path = ''
as $$
  select array_remove(array[
    case when nullif(btrim(m.photo_path), '') is not null then 'photo' end,
    case when m.injury_type is not null then 'injury' end,
    case when m.injury_date is not null then 'injury_date' end,
    case when nullif(btrim(m.city), '') is not null then 'city' end,
    case when nullif(btrim(m.state), '') is not null then 'state' end
  ], null)
  || coalesce((
    select array_agg('q:' || e.key order by e.key)
      from (values
        ('gender', nullif(btrim(m.gender), '') is not null),
        ('languages', coalesce(array_length(m.languages, 1), 0) > 0),
        ('how_injured', nullif(btrim(m.how_injured), '') is not null),
        ('detail', nullif(btrim(m.detail), '') is not null),
        ('marital_status', nullif(btrim(m.marital_status), '') is not null),
        ('has_children', m.has_children is not null),
        ('children_when', nullif(btrim(m.children_when), '') is not null),
        ('independence', nullif(btrim(m.independence), '') is not null),
        ('self_care', coalesce(array_length(m.self_care, 1), 0) > 0),
        ('employment', nullif(btrim(m.employment), '') is not null),
        ('field_of_work', nullif(btrim(m.field_of_work), '') is not null),
        ('education', nullif(btrim(m.education), '') is not null),
        ('education_when', nullif(btrim(m.education_when), '') is not null),
        ('interests', coalesce(array_length(m.interests, 1), 0) > 0),
        ('topics', coalesce(array_length(m.topics, 1), 0) > 0),
        ('wants_to_mentor', m.wants_to_mentor is not null),
        ('sports_equipment', nullif(btrim(m.sports_equipment), '') is not null),
        ('grants', nullif(btrim(m.grants), '') is not null),
        ('bio', nullif(btrim(m.bio), '') is not null)
      ) e(key, filled)
     where e.filled
  ), '{}');
$$;
