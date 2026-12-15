-- Local / test database, transactional: everything is rolled back.
-- Checks that home_feed's embedded opening-post numbers agree with
-- chat_post_scores, chat_post_view_counts, chat_post_likes and
-- chat_post_reactions for the same posts, and that "my" fields belong only
-- to auth.uid(), boost is visible only to admins, and blocked members'
-- likes/reactions are hidden.
\set ON_ERROR_STOP on
begin;

do $$
declare
  adm constant uuid := 'f0010000-1207-0000-0000-000000000001';
  ann constant uuid := 'f0010000-1207-0000-0000-000000000002';
  bob constant uuid := 'f0010000-1207-0000-0000-000000000003';
  cal constant uuid := 'f0010000-1207-0000-0000-000000000004';
  t_one constant uuid := 'f0010000-1207-0000-0001-000000000001';
  t_two constant uuid := 'f0010000-1207-0000-0001-000000000002';
  p_one constant uuid := 'f0010000-1207-0000-0002-000000000001';
  p_two constant uuid := 'f0010000-1207-0000-0002-000000000002';
  feed jsonb;
  o1 jsonb;
  o2 jsonb;
  s1 record;
  v1 bigint;
  s2 record;
  v2 bigint;
begin
  insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, is_admin) values
    (adm, 'peer', 'active', 'Probe Admin', '19991207001', '1980-01-01', 'T1–T6', 'CA', true),
    (ann, 'peer', 'active', 'Probe Ann',   '19991207002', '1980-01-01', 'T1–T6', 'CA', false),
    (bob, 'peer', 'active', 'Probe Bob',   '19991207003', '1980-01-01', 'T1–T6', 'CA', false),
    (cal, 'peer', 'active', 'Probe Cal',   '19991207004', '1980-01-01', 'T1–T6', 'CA', false);

  insert into public.chat_rooms (id, name, description, category, sort_order, opened_at, show_in_home)
    values ('probe-1207-feed-numbers', 'Probe Feed Numbers', 'For testing home_feed numbers.', 'Life', 9960, now(), true);

  insert into public.chat_topics (id, room_id, title, author_id) values
    (t_one, 'probe-1207-feed-numbers', 'First probe topic',  bob),
    (t_two, 'probe-1207-feed-numbers', 'Second probe topic', bob);

  insert into public.chat_posts (id, topic_id, author_id, body) values
    (p_one, t_one, bob, 'Opening post one'),
    (p_two, t_two, bob, 'Opening post two');

  update public.chat_topics set last_post_at = case id
    when t_one then now() + interval '10 years'
    else now() + interval '9 years'
  end where id in (t_one, t_two);

  -- Votes: Ann upvotes p_one, Cal downvotes p_one; Cal upvotes p_two, Ann downvotes p_two.
  insert into public.chat_post_likes (post_id, member_id) values
    (p_one, ann),
    (p_one, adm),
    (p_two, cal);
  insert into public.chat_post_downvotes (post_id, member_id) values
    (p_one, cal),
    (p_two, ann);

  -- Views: extra post view on p_one from Bob (author, excluded) and topic read from Cal.
  insert into public.chat_post_views (post_id, member_id) values (p_one, bob);
  insert into public.chat_topic_reads (topic_id, member_id, last_read_at) values (t_one, cal, now() + interval '1 minute');

  -- Admin boosts p_one.
  insert into public.chat_post_boosts (post_id, admin_id) values (p_one, adm);

  -- Reactions via chat_set_reaction as authenticated members.
  perform set_config('role', 'authenticated', true);

  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  perform public.chat_set_reaction('post', p_one, '❤️');

  perform set_config('request.jwt.claims', json_build_object('sub', cal, 'role', 'authenticated')::text, true);
  perform public.chat_set_reaction('post', p_one, '❤️');
  perform public.chat_set_reaction('post', p_two, '👍');

  -- 1. Check as Ann: matches chat_post_scores and chat_post_view_counts; boost is null.
  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  feed := public.home_feed('all', 'ranking', 40);
  select elem -> 'opening' -> 0 into o1 from jsonb_array_elements(feed) elem where elem ->> 'id' = t_one::text;
  select elem -> 'opening' -> 0 into o2 from jsonb_array_elements(feed) elem where elem ->> 'id' = t_two::text;
  if o1 is null or o2 is null then
    raise exception 'Expected probe topics in Ann home_feed';
  end if;

  select * into s1 from public.chat_post_scores(array[p_one]);
  select view_count into v1 from public.chat_post_view_counts(array[p_one]);
  select * into s2 from public.chat_post_scores(array[p_two]);
  select view_count into v2 from public.chat_post_view_counts(array[p_two]);

  if (o1 ->> 'score')::int is distinct from s1.score
     or (o1 ->> 'my_vote')::int is distinct from s1.my_vote
     or (o1 -> 'boost') <> 'null'::jsonb
     or (o1 ->> 'view_count')::bigint is distinct from v1
     or (o1 ->> 'like_count')::int is distinct from 2
     or (o1 ->> 'my_like')::boolean is distinct from true
     or (o1 -> 'reaction_counts') <> '[{"emoji":"❤️","count":2}]'::jsonb
     or (o1 -> 'my_reactions') <> '["❤️"]'::jsonb then
    raise exception 'Ann p_one mismatch: % (expected score=%, my_vote=%, view_count=%)', o1, s1.score, s1.my_vote, v1;
  end if;

  if (o2 ->> 'score')::int is distinct from s2.score
     or (o2 ->> 'my_vote')::int is distinct from s2.my_vote
     or (o2 ->> 'view_count')::bigint is distinct from v2
     or (o2 ->> 'like_count')::int is distinct from 1
     or (o2 ->> 'my_like')::boolean is distinct from false
     or (o2 -> 'reaction_counts') <> '[{"emoji":"👍","count":1}]'::jsonb
     or (o2 -> 'my_reactions') <> '[]'::jsonb then
    raise exception 'Ann p_two mismatch: % (expected score=%, my_vote=%, view_count=%)', o2, s2.score, s2.my_vote, v2;
  end if;

  -- 2. Check as Cal: "my" fields belong only to Cal, never Ann.
  perform set_config('request.jwt.claims', json_build_object('sub', cal, 'role', 'authenticated')::text, true);
  feed := public.home_feed('all', 'ranking', 40);
  select elem -> 'opening' -> 0 into o1 from jsonb_array_elements(feed) elem where elem ->> 'id' = t_one::text;
  select elem -> 'opening' -> 0 into o2 from jsonb_array_elements(feed) elem where elem ->> 'id' = t_two::text;

  if (o1 ->> 'my_vote')::int is distinct from -1
     or (o1 ->> 'my_like')::boolean is distinct from false
     or (o1 -> 'my_reactions') <> '["❤️"]'::jsonb
     or (o1 -> 'boost') <> 'null'::jsonb then
    raise exception 'Cal p_one my-fields mismatch: %', o1;
  end if;

  if (o2 ->> 'my_vote')::int is distinct from 1
     or (o2 ->> 'my_like')::boolean is distinct from true
     or (o2 -> 'my_reactions') <> '["👍"]'::jsonb then
    raise exception 'Cal p_two my-fields mismatch: %', o2;
  end if;

  -- 3. Check as Admin: boost is exposed and matches chat_post_scores.
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  feed := public.home_feed('all', 'ranking', 40);
  select elem -> 'opening' -> 0 into o1 from jsonb_array_elements(feed) elem where elem ->> 'id' = t_one::text;
  select * into s1 from public.chat_post_scores(array[p_one]);
  if (o1 ->> 'boost')::int is distinct from s1.boost then
    raise exception 'Admin boost mismatch: got %, expected %', o1 ->> 'boost', s1.boost;
  end if;

  -- 4. Blocking Cal hides Cal's like/reaction from Ann's counts.
  perform set_config('request.jwt.claims', json_build_object('sub', ann, 'role', 'authenticated')::text, true);
  perform public.block_member(cal);
  feed := public.home_feed('all', 'ranking', 40);
  select elem -> 'opening' -> 0 into o1 from jsonb_array_elements(feed) elem where elem ->> 'id' = t_one::text;
  select elem -> 'opening' -> 0 into o2 from jsonb_array_elements(feed) elem where elem ->> 'id' = t_two::text;

  if (o1 -> 'reaction_counts') <> '[{"emoji":"❤️","count":1}]'::jsonb
     or (o2 ->> 'like_count')::int is distinct from 0
     or (o2 -> 'reaction_counts') <> '[]'::jsonb then
    raise exception 'Blocked member likes/reactions leaked into Ann home_feed: o1=% o2=%', o1, o2;
  end if;

  -- Cached plans and shared totals must recheck the current member each time.
  if has_function_privilege('anon', 'private.home_card_numbers(uuid[])', 'execute') then
    raise exception 'anon may read Home numbers';
  end if;
  if (select count(*) from private.home_card_numbers(array[p_one, p_two])) <> 2 then
    raise exception 'standing openings missing';
  end if;
  perform public.block_member(bob);
  if exists (select from private.home_card_numbers(array[p_one, p_two])) then
    raise exception 'blocked author visible';
  end if;

  perform set_config('role', 'postgres', true);
  update public.chat_posts set removed_at = now() where id = p_one;
  update public.members set status = 'suspended' where id = cal;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', cal, 'role', 'authenticated')::text, true);
  if exists (select from private.home_card_numbers(array[p_one, p_two])) or public.home_feed() <> '[]'::jsonb then
    raise exception 'suspended reader sees Home';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', bob, 'role', 'authenticated')::text, true);
  if exists (select from private.home_card_numbers(array[p_one])) or
     not exists (select from private.home_card_numbers(array[p_two])) then
    raise exception 'removed post visible or standing post missing';
  end if;
  perform set_config('role', 'postgres', true);
  update public.chat_rooms set opened_at = null where id = 'probe-1207-feed-numbers';
  perform set_config('role', 'authenticated', true);
  if exists (select from private.home_card_numbers(array[p_two])) then
    raise exception 'closed room visible';
  end if;

  -- Anon cannot execute home_feed.
  if has_function_privilege('anon', 'public.home_feed(text, text, integer)', 'execute') then
    raise exception 'anon should not have execute on home_feed';
  end if;
end;
$$;

rollback;
\echo 'home_feed embedded numbers test passed; fixtures rolled back.'
