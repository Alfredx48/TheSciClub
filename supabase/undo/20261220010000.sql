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
      from jsonb_each(to_jsonb(m)) e
     where e.key = any (array[
             'gender', 'languages', 'how_injured', 'detail', 'marital_status',
             'has_children', 'children_when', 'independence', 'self_care',
             'employment', 'field_of_work', 'education', 'education_when',
             'interests', 'topics', 'wants_to_mentor', 'sports_equipment',
             'grants', 'bio'
           ])
       and case jsonb_typeof(e.value)
             when 'string' then btrim(e.value #>> '{}') <> ''
             when 'array' then jsonb_array_length(e.value) > 0
             when 'boolean' then true
             else false
           end
  ), '{}');
$$;
