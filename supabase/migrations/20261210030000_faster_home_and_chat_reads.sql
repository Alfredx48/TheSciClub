-- ============================================================================
-- Faster Home, Chat, storage photo checks, and RLS initplans
-- ============================================================================
-- Rewrites hot Home/Chat queries, storage photo lookups, and remaining
-- auth_rls_initplan policies while preserving every current staging definition
-- and leaving badge-count functions untouched (already optimized in
-- 20261208121000):
--   1. public.chat_authors (20261118226000): keeps security_barrier = true and
--      wraps auth.uid() and public.is_member() in initplan subqueries.
--   2. public.chat_post_scores(uuid[]) (20261118190000 + 20261118195000):
--      set-based aggregation over chat_post_likes, chat_post_downvotes, and
--      chat_post_boosts (14-day boost window), keeping authenticated and
--      service_role execute grants.
--   3. public.chat_mark_posts_seen(uuid[], text) (20261207080000): single
--      readable-posts CTE writing chat_post_view_devices and chat_post_views,
--      keeping `returns setof uuid` newly counted post IDs.
--   4. public.chat_my_threads() (20261204160000): single-pass SECURITY DEFINER
--      keeping the 18-column reaction-preview shape and explicit active/block
--      checks.
--   5. public.home_topics_ranked(integer) (20261120100000 + 20261205110000):
--      set-based ranking keeping the 4-hour upvote/downvote lift window and
--      hidden anonymous topic/post filters.
--   6. Storage photo lookup indexes (events_photo_path_idx,
--      events_more_photos_idx), public.event_photo_is_mine_to_see(text)
--      (20261206210000, using public.can_see_event(e.id) with UUID fast-path
--      PK lookup), and inline `name not like 'events/%'` short-circuit on
--      storage.objects.
--   7. Fixes 6 auth_rls_initplan policies on public.chat_listing_prices
--      (20261112120000) and public.chat_thread_mention_only (20261113150000).
--
-- Probes: supabase/tests/perf-a-sql-equivalence.sql,
--         supabase/tests/a-ranking-for-home-and-rooms.sql,
--         supabase/tests/a-reaction-shows-in-the-list.sql,
--         supabase/tests/home-feed-numbers.sql
-- Undo:   supabase/undo/20261210030000.sql
-- ============================================================================

-- ------------------------------------------------------ 1. chat_authors view
create or replace view public.chat_authors with (security_barrier = true) as
  select m.id,
         m.display_name,
         m.photo_path,
         m.photo_alt,
         m.avatar_color,
         m.level_range,
         m.exact_level,
         m.is_admin,
         (m.show_in_browse
           and m.status = 'active'::text
           and not exists (
             select 1 from public.member_blocks b
              where (b.blocker_id = (select auth.uid()) and b.blocked_id = m.id)
                 or (b.blocker_id = m.id and b.blocked_id = (select auth.uid()))
           )) as has_profile,
         m.username::text as username,
         m.injury_type,
         m.condition_name,
         public.injury_stage(m.injury_date) as injury_stage,
         public.injury_band(m.injury_date) as injury_band
    from public.members m
   where (select public.is_member());

-- ---------------------------------------------------- 2. set-based post scores
create or replace function public.chat_post_scores(post_ids uuid[])
returns table(post_id uuid, score integer, my_vote smallint, boost integer)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select auth.uid() as id,
           public.is_admin() as admin,
           public.my_readable_room_ids() as rooms
  ),
  posts as materialized (
    select p.id
      from public.chat_posts p
      join public.chat_topics t on t.id = p.topic_id
      cross join me
     where p.id = any(post_ids[1:1000])
       and t.room_id = any(me.rooms)
  ),
  likes as (
    select l.post_id,
           count(*)::integer as cnt,
           bool_or(l.member_id = (select id from me)) as mine
      from public.chat_post_likes l
      join posts p on p.id = l.post_id
     group by l.post_id
  ),
  downs as (
    select d.post_id,
           count(*)::integer as cnt,
           bool_or(d.member_id = (select id from me)) as mine
      from public.chat_post_downvotes d
      join posts p on p.id = d.post_id
     group by d.post_id
  ),
  boosts as (
    select distinct b.post_id
      from public.chat_post_boosts b
      join posts p on p.id = b.post_id
     where (select admin from me)
       and b.boosted_at > now() - interval '14 days'
  )
  select p.id as post_id,
         (coalesce(l.cnt, 0) - coalesce(d.cnt, 0))::integer as score,
         case
           when coalesce(l.mine, false) then 1
           when coalesce(d.mine, false) then -1
           else 0
         end::smallint as my_vote,
         case
           when (select admin from me) then case when b.post_id is not null then 10 else 0 end
         end as boost
    from posts p
    left join likes l on l.post_id = p.id
    left join downs d on d.post_id = p.id
    left join boosts b on b.post_id = p.id;
$$;

revoke all on function public.chat_post_scores(uuid[]) from public, anon;
grant execute on function public.chat_post_scores(uuid[]) to authenticated, service_role;

-- ------------------------------------------- 3. single-join mark posts seen
-- Keeps 20261207080000's `returns setof uuid` (newly counted post ids) while
-- joining chat_posts + chat_topics once instead of twice.
create or replace function public.chat_mark_posts_seen(post_ids uuid[], device text)
returns setof uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if device is null or device not in ('mobile', 'desktop') then
    raise exception 'A device is mobile or desktop.' using errcode = '22023';
  end if;
  if not public.is_active_member() then
    return;
  end if;

  return query
  with readable as materialized (
    select p.id, p.topic_id, p.created_at
      from public.chat_posts p
      join public.chat_topics t on t.id = p.topic_id
     where p.id = any(post_ids[1:200])
       and p.removed_at is null
       and p.author_id is distinct from (select auth.uid())
       and t.room_id = any((select public.my_readable_room_ids())::text[])
  ),
  devices as (
    insert into public.chat_post_view_devices (post_id, member_id, device)
    select r.id, (select auth.uid()), device from readable r
    on conflict do nothing
  ),
  inserted as (
    insert into public.chat_post_views (post_id, member_id)
    select r.id, (select auth.uid()) from readable r
    on conflict do nothing
    returning post_id
  )
  select i.post_id
    from inserted i
    join readable r on r.id = i.post_id
   where not exists (
       select 1 from public.chat_topic_reads tr
        where tr.topic_id = r.topic_id
          and tr.member_id = (select auth.uid())
          and tr.last_read_at >= r.created_at
     )
     and not exists (
       select 1 from public.chat_post_likes l
        where l.post_id = i.post_id
          and l.member_id = (select auth.uid())
     )
     and not exists (
       select 1 from public.chat_post_reactions x
        where x.target_id = i.post_id
          and x.member_id = (select auth.uid())
     );
end;
$$;

revoke all on function public.chat_mark_posts_seen(uuid[], text) from public, anon;
grant execute on function public.chat_mark_posts_seen(uuid[], text) to authenticated;

-- --------------------------------------------------- 4. faster chat_my_threads
-- Keeps 20261204160000's 18-column signature (including newest reaction).
drop function if exists public.chat_my_threads();
create function public.chat_my_threads()
returns table(
  id uuid,
  kind text,
  name text,
  event_id uuid,
  created_at timestamptz,
  last_message_at timestamptz,
  member_count bigint,
  other_member_id uuid,
  last_body text,
  last_author_id uuid,
  last_at timestamptz,
  last_removed boolean,
  unread boolean,
  photo_path text,
  last_notice text,
  last_reaction text,
  last_reaction_by uuid,
  last_reaction_to text
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select auth.uid() as id,
           public.is_member() as member,
           private.my_hidden_member_ids() as hidden,
           public.my_blocked_member_ids() as blocked
  ),
  mine as materialized (
    select tm.thread_id, tm.last_read_at
      from public.chat_thread_members tm
      join me on me.member and tm.member_id = me.id
  ),
  roster as (
    select tm.thread_id,
           count(*) as member_count,
           min(tm.member_id::text) filter (where tm.member_id <> me.id)::uuid as other_member_id,
           bool_or(tm.member_id = any(me.blocked)) as has_blocked
      from public.chat_thread_members tm
      join mine on mine.thread_id = tm.thread_id
      cross join me
     group by tm.thread_id
  )
  select
    t.id,
    t.kind,
    t.name,
    t.event_id,
    t.created_at,
    t.last_message_at,
    r.member_count,
    case when t.kind = 'direct' then r.other_member_id end as other_member_id,
    newest.body as last_body,
    newest.author_id as last_author_id,
    newest.created_at as last_at,
    newest.removed_at is not null as last_removed,
    exists (
      select 1
        from public.chat_messages n
       where n.thread_id = t.id
         and n.created_at > mine.last_read_at
         and n.author_id is distinct from me.id
         and not coalesce(n.author_id = any(me.hidden), false)
    ) as unread,
    t.photo_path,
    newest.notice as last_notice,
    reacted.emoji as last_reaction,
    reacted.member_id as last_reaction_by,
    reacted.body as last_reaction_to
  from mine
  join public.chat_threads t on t.id = mine.thread_id
  join roster r on r.thread_id = t.id
  cross join me
  left join lateral (
    select g.body, g.author_id, g.created_at, g.removed_at, g.notice
      from public.chat_messages g
     where g.thread_id = t.id
       and not coalesce(g.author_id = any(me.hidden), false)
     order by g.created_at desc, g.id desc
     limit 1
  ) newest on true
  left join lateral (
    select x.emoji, x.member_id, m.body
      from public.chat_message_reactions x
      join public.chat_messages m on m.id = x.target_id
     where x.thread_id = t.id
       and x.emoji is not null
       and x.reacted_at is not null
       and x.reacted_at > newest.created_at
       and m.removed_at is null
       and m.notice is null
       and not coalesce(x.member_id = any(me.hidden), false)
       and not coalesce(m.author_id = any(me.hidden), false)
     order by x.reacted_at desc
     limit 1
  ) reacted on true
  where not (t.kind = 'direct' and coalesce(r.has_blocked, false))
  order by t.last_message_at desc;
$$;

revoke all on function public.chat_my_threads() from public, anon;
grant execute on function public.chat_my_threads() to authenticated;

-- ------------------------------------------- 5. set-based home_topics_ranked
-- Preserves 20261205110000's 4-hour vote lift window (liked_at / downvoted_at
-- > now() - interval '4 hours') and anonymous hidden-member filters.
create or replace function public.home_topics_ranked(max_rows integer default 40)
returns table(topic_id uuid, rank double precision, previews jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select public.my_readable_room_ids() as rooms,
           private.my_hidden_member_ids() as hidden,
           private.my_hidden_anonymous_topic_ids() as hidden_anon_topics,
           private.my_hidden_anonymous_post_ids() as hidden_anon_posts
  ),
  candidates as materialized (
    select t.id, t.author_id, t.last_post_at
      from public.chat_topics t
      join public.chat_rooms room on room.id = t.room_id
      cross join me
     where room.show_in_home and room.opened_at is not null
       and t.room_id = any(me.rooms)
       and not coalesce(t.author_id = any(me.hidden), false)
       and not (t.anonymous and t.id = any(me.hidden_anon_topics))
     order by t.last_post_at desc, t.id desc
     limit 300
  ),
  openings as materialized (
    select c.id as topic_id, c.author_id, c.last_post_at,
           case when op.removed_at is null then op.id end as opening_id
      from candidates c
      left join lateral (
        select p.id, p.removed_at
          from public.chat_posts p
         where p.topic_id = c.id
         order by p.created_at, p.id
         limit 1
      ) op on true
  ),
  opening_boosts as (
    select b.post_id, max(b.boosted_at) as boosted_at
      from public.chat_post_boosts b
      join openings o on o.opening_id = b.post_id
     group by b.post_id
  ),
  opening_likes as (
    select l.post_id, count(*) as cnt
      from public.chat_post_likes l
      join openings o on o.opening_id = l.post_id
     where l.member_id is distinct from o.author_id
       and l.liked_at > now() - interval '4 hours'
     group by l.post_id
  ),
  opening_downs as (
    select d.post_id, count(*) as cnt
      from public.chat_post_downvotes d
      join openings o on o.opening_id = d.post_id
     where d.downvoted_at > now() - interval '4 hours'
     group by d.post_id
  ),
  ranked as materialized (
    select o.topic_id as id, o.last_post_at,
           (extract(epoch from greatest(o.last_post_at, ob.boosted_at)) / 3600.0
            + 4 * least(greatest(coalesce(ol.cnt, 0) - coalesce(od.cnt, 0), 0), 12))::double precision as rank
      from openings o
      left join opening_boosts ob on ob.post_id = o.opening_id
      left join opening_likes ol on ol.post_id = o.opening_id
      left join opening_downs od on od.post_id = o.opening_id
     order by rank desc, o.last_post_at desc, o.topic_id desc
     limit least(greatest(coalesce(max_rows, 40), 1), 100)
  ),
  reply_rows as materialized (
    select r.id as topic_id, p.id, p.created_at, p.author_id
      from ranked r
      cross join me
      join public.chat_posts p on p.topic_id = r.id
      cross join lateral (
        select f.id from public.chat_posts f where f.topic_id = r.id
         order by f.created_at, f.id limit 1
      ) opening
     where p.removed_at is null
       and (p.reply_to is null or p.reply_to = opening.id)
       and p.id <> opening.id
       and not coalesce(p.author_id = any(me.hidden), false)
       and not (p.anonymous and p.id = any(me.hidden_anon_posts))
  ),
  reply_likes as (
    select l.post_id, count(*)::integer as cnt
      from public.chat_post_likes l
      join reply_rows r on r.id = l.post_id
     group by l.post_id
  ),
  reply_downs as (
    select d.post_id, count(*)::integer as cnt
      from public.chat_post_downvotes d
      join reply_rows r on r.id = d.post_id
     group by d.post_id
  ),
  scored as materialized (
    select r.topic_id, r.id, r.created_at, r.author_id,
           (coalesce(rl.cnt, 0) - coalesce(rd.cnt, 0))::integer as score,
           false as unread
      from reply_rows r
      left join reply_likes rl on rl.post_id = r.id
      left join reply_downs rd on rd.post_id = r.id
     where coalesce(rl.cnt, 0) - coalesce(rd.cnt, 0) >= 0
  ),
  picks as (
    select r.id as topic_id, r.rank, r.last_post_at,
      (select s.id from scored s where s.topic_id = r.id and s.score >= 1
        order by s.score desc, s.created_at desc, s.id desc limit 1) as top_id,
      (select s.id from scored s where s.topic_id = r.id and s.unread
        order by s.created_at, s.id limit 1) as unread_id,
      (select s.id from scored s where s.topic_id = r.id
        order by s.created_at desc, s.id desc limit 1) as newest_id
    from ranked r
  ),
  picks2 as (
    select p.*,
      coalesce(
        case when p.unread_id is distinct from p.top_id then p.unread_id end,
        (select s.id from scored s where s.topic_id = p.topic_id
           and s.id is distinct from p.top_id
         order by s.created_at desc, s.id desc limit 1)
      ) as second_id
    from picks p
  ),
  picks3 as (
    select p.*,
      case
        when p.top_id is not null then null
        else (select s.id from scored s where s.topic_id = p.topic_id
                and s.id is distinct from p.second_id
              order by s.created_at desc, s.id desc limit 1)
      end as third_id
    from picks2 p
  )
  select p.topic_id, p.rank,
    coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind) order by x.ord)
               filter (where x.id is not null), '[]'::jsonb)
  from picks3 p
  cross join lateral (values
    (1, p.top_id, 'top'),
    (2, p.second_id, case when p.second_id = p.unread_id then 'unread'
                          when p.second_id = p.newest_id then 'latest' else 'reply' end),
    (3, p.third_id, 'reply')
  ) as x(ord, id, kind)
  group by p.topic_id, p.rank, p.last_post_at
  order by p.rank desc, p.last_post_at desc, p.topic_id desc;
$$;

revoke all on function public.home_topics_ranked(integer) from public, anon;
grant execute on function public.home_topics_ranked(integer) to authenticated;

-- ------------------------------------------- 6. storage photo indexes & helper
create index if not exists events_photo_path_idx
  on public.events (photo_path)
  where photo_path is not null;

create index if not exists events_more_photos_idx
  on public.events using gin (more_photos jsonb_path_ops)
  where more_photos is not null and more_photos <> '[]'::jsonb;

create or replace function public.event_photo_is_mine_to_see(object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  part text;
  ev_id uuid;
  needle jsonb;
begin
  if object_name not like 'events/%' then
    return true;
  end if;

  needle := jsonb_build_array(jsonb_build_object('path', object_name));
  part := split_part(object_name, '/', 2);

  -- Fast PK lookup when the folder is an event UUID (avoids e.id::text seq scan).
  if part ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    ev_id := part::uuid;
    if exists (
      select 1 from public.events e
       where e.id = ev_id
         and (e.photo_path = object_name or e.more_photos @> needle)
         and public.can_see_event(e.id)
    ) then
      return true;
    end if;
  end if;

  if exists (
    select 1 from public.events e
     where e.photo_path = object_name
       and public.can_see_event(e.id)
  ) or exists (
    select 1 from public.events e
     where e.more_photos @> needle
       and public.can_see_event(e.id)
  ) then
    return true;
  end if;

  return not exists (
    select 1 from public.events e where e.photo_path = object_name
  ) and not exists (
    select 1 from public.events e where e.more_photos @> needle
  );
end;
$$;

revoke all on function public.event_photo_is_mine_to_see(text) from public, anon;
grant execute on function public.event_photo_is_mine_to_see(text) to authenticated;

-- Short-circuit non-event photos inline so signing member avatars does not
-- enter event_photo_is_mine_to_see(name) on every object.
alter policy "a signed-in account reads the photographs it may see" on storage.objects
  using (
    bucket_id = 'photos'::text
    and (
      ((select public.is_member())
        and (name not like 'events/%' or public.event_photo_is_mine_to_see(name)))
      or (storage.foldername(name))[1] = 'organizations'::text
      or (storage.foldername(name))[1] = ((select auth.uid()))::text
      or public.photo_is_my_claimable(name)
    )
  );

-- ------------------------------------ 7. fix 6 auth_rls_initplan policies
drop policy if exists "the seller sets their own listing's price" on public.chat_listing_prices;
create policy "the seller sets their own listing's price"
  on public.chat_listing_prices
  for insert to authenticated
  with check (
    (select public.is_active_member())
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = (select auth.uid())
         and t.room_id = 'for-sale'
    )
  );

drop policy if exists "the seller changes their own listing's price" on public.chat_listing_prices;
create policy "the seller changes their own listing's price"
  on public.chat_listing_prices
  for update to authenticated
  using (
    (select public.is_active_member())
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = (select auth.uid())
         and t.room_id = 'for-sale'
    )
  )
  with check (
    (select public.is_active_member())
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = (select auth.uid())
         and t.room_id = 'for-sale'
    )
  );

drop policy if exists "the seller takes their own listing's price off" on public.chat_listing_prices;
create policy "the seller takes their own listing's price off"
  on public.chat_listing_prices
  for delete to authenticated
  using (
    (select public.is_active_member())
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = (select auth.uid())
    )
  );

drop policy if exists "members read their own mention-only" on public.chat_thread_mention_only;
create policy "members read their own mention-only" on public.chat_thread_mention_only
  for select using (member_id = (select auth.uid()));

drop policy if exists "members set their own mention-only" on public.chat_thread_mention_only;
create policy "members set their own mention-only" on public.chat_thread_mention_only
  for insert with check (member_id = (select auth.uid()) and public.is_thread_member(thread_id));

drop policy if exists "members clear their own mention-only" on public.chat_thread_mention_only;
create policy "members clear their own mention-only" on public.chat_thread_mention_only
  for delete using (member_id = (select auth.uid()));

notify pgrst, 'reload schema';
