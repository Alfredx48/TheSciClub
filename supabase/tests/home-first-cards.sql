-- Run on a seeded test project. The full feed is the reference for visibility,
-- ranking, author projections, and opening posts.
begin;
do $$
declare
  readers uuid[];
  reader uuid;
  result jsonb;
  expected jsonb;
begin
  if has_function_privilege('anon', 'public.home_first_cards()', 'execute')
     or has_function_privilege('anon', 'private.home_first_topic_ids()', 'execute') then
    raise exception 'Anonymous execution must be denied';
  end if;
  select array(select id from public.members where status = 'active' order by id limit 4)
    into readers;
  if cardinality(readers) = 0 then
    raise exception 'Seed an active member before running this test';
  end if;
  set local role authenticated;
  foreach reader in array readers loop
    perform set_config('request.jwt.claim.sub', reader::text, true);
    result := public.home_first_cards();
    if result->'member'->>'id' is distinct from reader::text then
      raise exception 'Wrong Home viewer';
    end if;
    -- Reply quotes and the controls' totals arrive in the full feed.
    select coalesce(jsonb_agg(
      card || jsonb_build_object(
        'previews', '[]'::jsonb, 'replies', '[]'::jsonb,
        'opening', case when jsonb_array_length(card->'opening') = 0 then '[]'::jsonb
          else jsonb_build_array((card->'opening'->0) - array[
            'score','my_vote','boost','view_count','like_count','my_like','reaction_counts','my_reactions'
          ]) end
      ) order by pos), '[]'::jsonb)
      into expected
      from jsonb_array_elements(public.home_feed('all', 'ranking', 40))
        with ordinality as r(card, pos) where pos <= 2;
    if result->'cards' is distinct from expected then
      raise exception 'First Home cards differ from full feed';
    end if;
  end loop;
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  if public.home_first_cards() is distinct from '{"member":null,"cards":null}'::jsonb then
    raise exception 'Missing member must see no Home data';
  end if;
end;
$$;
rollback;
