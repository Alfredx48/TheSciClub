-- ============================================================================
-- Home keeps shared totals: each post's votes, latest boost and reactions, and
-- each topic's opening post, kept by triggers instead of counted per read
-- ============================================================================
-- Everything stored here is the same for every member. Nothing a member is
-- allowed to see, and no member's own Home, is stored: who is hidden, which
-- rooms are readable, "mine" fields and the 4 hour vote lift are worked out
-- live on every read, as before.
--
--   private.chat_post_engagement   one row per post that was ever voted on or
--     boosted: likes, downvotes, the latest boost, and last_voted_at, an upper
--     bound on the newest vote, so the 4 hour lift is only counted for posts
--     voted on in the last 4 hours.
--   private.chat_post_reaction_totals  (post, emoji) -> how many.
--   private.chat_topic_openings  topic -> its first post (created_at, id),
--     whether or not it was taken down, and whether it was.
--
-- Read by (same signatures, results and grants):
--   private.chat_post_score, private.chat_topic_rank, public.chat_post_scores,
--   public.home_topics_ranked, public.home_feed, and the 'upvotes' order of
--   public.home_topics_shown. New: private.home_post_engagement(uuid[]), the
--   likes and reactions on Home's opening posts as the row policies on
--   chat_post_likes and chat_post_reactions would show them: shared totals
--   less what the reader's hidden members did.
--
-- Kept fresh by triggers in the same transaction as the write (so never
-- stale); private.home_totals_drift() lists any difference from a full count
-- and private.home_totals_rebuild() recounts everything.
--
-- Undo:  supabase/undo/20261212160000.sql
-- ============================================================================

-- ------------------------------------------------------------------ tables
create table private.chat_post_engagement (
  post_id uuid primary key references public.chat_posts(id) on delete cascade,
  likes integer not null default 0,
  downvotes integer not null default 0,
  last_voted_at timestamptz,
  boosted_at timestamptz
);

create table private.chat_post_reaction_totals (
  post_id uuid not null references public.chat_posts(id) on delete cascade,
  emoji text not null,
  n integer not null,
  primary key (post_id, emoji)
);

create table private.chat_topic_openings (
  topic_id uuid primary key references public.chat_topics(id) on delete cascade,
  first_post_id uuid not null,
  first_created_at timestamptz not null,
  first_removed boolean not null
);

alter table private.chat_post_engagement enable row level security;
alter table private.chat_post_reaction_totals enable row level security;
alter table private.chat_topic_openings enable row level security;
revoke all on private.chat_post_engagement, private.chat_post_reaction_totals,
  private.chat_topic_openings from public, anon, authenticated;

-- --------------------------------------------------------------- upkeep
create or replace function private.home_vote_totals_keep()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  is_like constant boolean := tg_table_name = 'chat_post_likes';
  old_post uuid;
  new_post uuid;
  new_at timestamptz;
begin
  if tg_op in ('UPDATE', 'DELETE') then old_post := old.post_id; end if;
  if tg_op in ('INSERT', 'UPDATE') then
    new_post := new.post_id;
    if is_like then new_at := new.liked_at; else new_at := new.downvoted_at; end if;
  end if;

  if old_post is not null and old_post is distinct from new_post then
    -- Update only: the post may be going, and its totals with it.
    update private.chat_post_engagement e
       set likes = e.likes - case when is_like then 1 else 0 end,
           downvotes = e.downvotes - case when is_like then 0 else 1 end
     where e.post_id = old_post;
  end if;

  if new_post is not null then
    insert into private.chat_post_engagement as e (post_id, likes, downvotes, last_voted_at)
    values (new_post,
            case when is_like and old_post is distinct from new_post then 1 else 0 end,
            case when not is_like and old_post is distinct from new_post then 1 else 0 end,
            new_at)
    on conflict (post_id) do update
       set likes = e.likes + excluded.likes,
           downvotes = e.downvotes + excluded.downvotes,
           last_voted_at = greatest(e.last_voted_at, excluded.last_voted_at);
  end if;
  return null;
end;
$$;

create or replace function private.home_boost_totals_keep()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    update private.chat_post_engagement e
       set boosted_at = (select max(b.boosted_at) from public.chat_post_boosts b
                          where b.post_id = old.post_id)
     where e.post_id = old.post_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    insert into private.chat_post_engagement as e (post_id, boosted_at)
    values (new.post_id, new.boosted_at)
    on conflict (post_id) do update
       set boosted_at = case when tg_op = 'UPDATE'
         then (select max(b.boosted_at) from public.chat_post_boosts b
                where b.post_id = excluded.post_id)
         -- Monotone, so two boosts at once cannot lose the later one.
         else greatest(e.boosted_at, excluded.boosted_at) end;
  end if;
  return null;
end;
$$;

create or replace function private.home_reaction_totals_keep()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_post uuid;
  old_emoji text;
  new_post uuid;
  new_emoji text;
begin
  if tg_op in ('UPDATE', 'DELETE') then old_post := old.target_id; old_emoji := old.emoji; end if;
  if tg_op in ('INSERT', 'UPDATE') then new_post := new.target_id; new_emoji := new.emoji; end if;
  if (old_post, old_emoji) is not distinct from (new_post, new_emoji) then
    return null;
  end if;

  if old_emoji is not null then
    update private.chat_post_reaction_totals r set n = r.n - 1
     where r.post_id = old_post and r.emoji = old_emoji;
    delete from private.chat_post_reaction_totals r
     where r.post_id = old_post and r.emoji = old_emoji and r.n <= 0;
  end if;
  if new_emoji is not null then
    insert into private.chat_post_reaction_totals as r (post_id, emoji, n)
    values (new_post, new_emoji, 1)
    on conflict (post_id, emoji) do update set n = r.n + 1;
  end if;
  return null;
end;
$$;

-- A topic's first post, worked out again. The topic row is locked first, as
-- chat_bump_topic's update locks it for every new post, so two writers in one
-- topic take turns and the second sees the first's post.
create or replace function private.home_opening_refresh(topic uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.chat_topics t where t.id = topic for no key update;
  if not found then
    return; -- the topic is going; its row goes by cascade
  end if;
  insert into private.chat_topic_openings as o
    (topic_id, first_post_id, first_created_at, first_removed)
  select f.topic_id, f.id, f.created_at, f.removed_at is not null
    from public.chat_posts f
   where f.topic_id = topic
   order by f.created_at, f.id
   limit 1
  on conflict (topic_id) do update
     set first_post_id = excluded.first_post_id,
         first_created_at = excluded.first_created_at,
         first_removed = excluded.first_removed;
  if not found then
    delete from private.chat_topic_openings o where o.topic_id = topic;
  end if;
end;
$$;

create or replace function private.home_opening_keep()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- A reply, the usual case, is after the first post: nothing to do.
    if not exists (
      select 1 from private.chat_topic_openings o
       where o.topic_id = new.topic_id
         and (o.first_created_at, o.first_post_id) < (new.created_at, new.id)
    ) then
      perform private.home_opening_refresh(new.topic_id);
    end if;
    return null;
  end if;
  if tg_op = 'UPDATE' then
    perform private.home_opening_refresh(new.topic_id);
  end if;
  if old.topic_id is distinct from (case when tg_op = 'UPDATE' then new.topic_id end) then
    perform private.home_opening_refresh(old.topic_id);
  end if;
  return null;
end;
$$;

revoke all on function private.home_vote_totals_keep(), private.home_boost_totals_keep(),
  private.home_reaction_totals_keep(), private.home_opening_refresh(uuid),
  private.home_opening_keep() from public, anon, authenticated;

create trigger chat_post_likes_home_totals
  after insert or update or delete on public.chat_post_likes
  for each row execute function private.home_vote_totals_keep();
create trigger chat_post_downvotes_home_totals
  after insert or update or delete on public.chat_post_downvotes
  for each row execute function private.home_vote_totals_keep();
create trigger chat_post_boosts_home_totals
  after insert or update or delete on public.chat_post_boosts
  for each row execute function private.home_boost_totals_keep();
create trigger chat_post_reactions_home_totals
  after insert or update or delete on public.chat_post_reactions
  for each row execute function private.home_reaction_totals_keep();
create trigger chat_posts_home_opening_new
  after insert on public.chat_posts
  for each row execute function private.home_opening_keep();
create trigger chat_posts_home_opening_moved
  after update on public.chat_posts
  for each row
  when (old.topic_id is distinct from new.topic_id
        or old.created_at is distinct from new.created_at
        or (old.removed_at is null) <> (new.removed_at is null))
  execute function private.home_opening_keep();
create trigger chat_posts_home_opening_gone
  after delete on public.chat_posts
  for each row execute function private.home_opening_keep();

-- ---------------------------------------------------- full count and check
create or replace function private.home_totals_rebuild()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  lock table public.chat_post_likes, public.chat_post_downvotes, public.chat_post_boosts,
    public.chat_post_reactions, public.chat_posts, public.chat_topics in share mode;

  delete from private.chat_post_engagement;
  insert into private.chat_post_engagement (post_id, likes, downvotes, last_voted_at, boosted_at)
  select x.post_id, sum(x.likes)::integer, sum(x.downs)::integer, max(x.voted_at), max(x.boosted_at)
    from (
      select l.post_id, 1 as likes, 0 as downs, l.liked_at as voted_at, null::timestamptz as boosted_at
        from public.chat_post_likes l
      union all
      select d.post_id, 0, 1, d.downvoted_at, null from public.chat_post_downvotes d
      union all
      select b.post_id, 0, 0, null, b.boosted_at from public.chat_post_boosts b
    ) x
   group by x.post_id;

  delete from private.chat_post_reaction_totals;
  insert into private.chat_post_reaction_totals (post_id, emoji, n)
  select r.target_id, r.emoji, count(*)::integer
    from public.chat_post_reactions r
   where r.emoji is not null
   group by r.target_id, r.emoji;

  delete from private.chat_topic_openings;
  insert into private.chat_topic_openings (topic_id, first_post_id, first_created_at, first_removed)
  select distinct on (p.topic_id) p.topic_id, p.id, p.created_at, p.removed_at is not null
    from public.chat_posts p
   order by p.topic_id, p.created_at, p.id;
end;
$$;

-- Every difference between what is stored and a full count; none is right.
create or replace function private.home_totals_drift()
returns table(kind text, key text, stored text, counted text)
language sql
stable
security definer
set search_path = ''
as $$
  with counted as (
    select x.post_id, sum(x.likes)::integer as likes, sum(x.downs)::integer as downvotes,
           max(x.voted_at) as voted_at, max(x.boosted_at) as boosted_at
      from (
        select l.post_id, 1 as likes, 0 as downs, l.liked_at as voted_at, null::timestamptz as boosted_at
          from public.chat_post_likes l
        union all
        select d.post_id, 0, 1, d.downvoted_at, null from public.chat_post_downvotes d
        union all
        select b.post_id, 0, 0, null, b.boosted_at from public.chat_post_boosts b
      ) x
     group by x.post_id
  )
  select 'post', coalesce(s.post_id, c.post_id)::text,
         concat_ws(' ', s.likes, s.downvotes, s.boosted_at),
         concat_ws(' ', coalesce(c.likes, 0), coalesce(c.downvotes, 0), c.boosted_at)
    from private.chat_post_engagement s
    full join counted c on c.post_id = s.post_id
   where coalesce(s.likes, 0) <> coalesce(c.likes, 0)
      or coalesce(s.downvotes, 0) <> coalesce(c.downvotes, 0)
      or s.boosted_at is distinct from c.boosted_at
      -- An upper bound: it may be later than the newest vote, never earlier.
      or (c.voted_at is not null and not coalesce(s.last_voted_at >= c.voted_at, false))
  union all
  select 'reaction', coalesce(s.post_id, c.post_id)::text || ' ' || coalesce(s.emoji, c.emoji),
         s.n::text, c.n::text
    from private.chat_post_reaction_totals s
    full join (
      select r.target_id as post_id, r.emoji, count(*)::integer as n
        from public.chat_post_reactions r where r.emoji is not null
       group by r.target_id, r.emoji
    ) c on c.post_id = s.post_id and c.emoji = s.emoji
   where s.n is distinct from c.n
  union all
  select 'opening', coalesce(s.topic_id, c.topic_id)::text,
         concat_ws(' ', s.first_post_id, s.first_removed),
         concat_ws(' ', c.id, c.removed)
    from private.chat_topic_openings s
    full join (
      select distinct on (p.topic_id) p.topic_id, p.id, p.created_at, p.removed_at is not null as removed
        from public.chat_posts p
       order by p.topic_id, p.created_at, p.id
    ) c on c.topic_id = s.topic_id
   where s.first_post_id is distinct from c.id
      or s.first_created_at is distinct from c.created_at
      or s.first_removed is distinct from c.removed;
$$;

revoke all on function private.home_totals_rebuild(), private.home_totals_drift()
  from public, anon, authenticated;

select private.home_totals_rebuild();

-- ------------------------------------------------- readers, same results
create or replace function private.chat_post_score(post uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case when post is null then 0 else coalesce(
    (select e.likes - e.downvotes from private.chat_post_engagement e where e.post_id = post), 0
  ) end;
$$;

create or replace function private.chat_topic_rank(topic uuid, viewer uuid)
returns double precision
language sql
stable
security definer
set search_path = ''
as $$
  select extract(epoch from greatest(t.last_post_at, e.boosted_at)) / 3600
    + 4 * least(greatest(coalesce(
        case when e.last_voted_at > now() - interval '4 hours' then
            (select count(*) from public.chat_post_likes l
              where l.post_id = o.first_post_id and l.member_id is distinct from t.author_id
                and l.liked_at > now() - interval '4 hours')
          - (select count(*) from public.chat_post_downvotes d
              where d.post_id = o.first_post_id
                and d.downvoted_at > now() - interval '4 hours')
        end,
      0), 0), 12)
  from public.chat_topics t
  left join private.chat_topic_openings o on o.topic_id = t.id and not o.first_removed
  left join private.chat_post_engagement e on e.post_id = o.first_post_id
  where t.id = topic;
$$;

comment on function private.chat_topic_rank(uuid, uuid) is
  'A topic''s place, the same for every member: the later of its last activity and an administrator''s boost of its opening post, in hours, plus 4 a vote made in the last 4 hours (at most 48). viewer is unused (20261205110000). Reads the shared totals (20261212160000).';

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
  )
  select p.id as post_id,
         coalesce(e.likes - e.downvotes, 0)::integer as score,
         case
           when exists (select 1 from public.chat_post_likes l
                         where l.post_id = p.id and l.member_id = (select id from me)) then 1
           when exists (select 1 from public.chat_post_downvotes d
                         where d.post_id = p.id and d.member_id = (select id from me)) then -1
           else 0
         end::smallint as my_vote,
         case
           when (select admin from me) then
             case when e.boosted_at > now() - interval '14 days' then 10 else 0 end
         end as boost
    from posts p
    left join private.chat_post_engagement e on e.post_id = p.id;
$$;

revoke all on function public.chat_post_scores(uuid[]) from public, anon;
grant execute on function public.chat_post_scores(uuid[]) to authenticated, service_role;

-- Likes and reactions on posts as the reader's row policies would show them:
-- on a post and topic the reader may read (the policies' own check runs
-- through chat_posts' and chat_topics' policies: a readable room, no hidden
-- writer, no hidden anonymous post or topic), reactions only on a post still
-- standing, and none by a member hidden from the reader. Shared totals less
-- the hidden members' own.
create or replace function private.home_post_engagement(post_ids uuid[])
returns table(post_id uuid, like_count integer, my_like boolean,
              reaction_counts jsonb, my_reactions jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select auth.uid() as id,
           public.my_readable_room_ids() as rooms,
           private.my_hidden_member_ids() as hidden,
           private.my_hidden_anonymous_topic_ids() as hidden_anon_topics,
           private.my_hidden_anonymous_post_ids() as hidden_anon_posts
  ),
  posts as materialized (
    select p.id, p.removed_at is null as standing
      from public.chat_posts p
      join public.chat_topics t on t.id = p.topic_id
      cross join me
     where p.id = any(post_ids[1:1000])
       and t.room_id = any(me.rooms)
       and not coalesce(t.author_id = any(me.hidden), false)
       and not (t.anonymous and t.id = any(me.hidden_anon_topics))
       and not coalesce(p.author_id = any(me.hidden), false)
       and not (p.anonymous and p.id = any(me.hidden_anon_posts))
  ),
  hidden_likes as (
    select l.post_id, count(*)::integer as n
      from posts p
      cross join me
      cross join lateral unnest(me.hidden) h(id)
      join public.chat_post_likes l on l.post_id = p.id and l.member_id = h.id
     group by l.post_id
  ),
  hidden_reactions as (
    select x.target_id as post_id, x.emoji, count(*)::integer as n
      from posts p
      cross join me
      cross join lateral unnest(me.hidden) h(id)
      join public.chat_post_reactions x on x.target_id = p.id and x.member_id = h.id
     where p.standing and x.emoji is not null
     group by x.target_id, x.emoji
  ),
  reaction_counts as (
    select r.post_id, r.emoji, r.n - coalesce(hr.n, 0) as count
      from posts p
      join private.chat_post_reaction_totals r on r.post_id = p.id
      left join hidden_reactions hr on hr.post_id = r.post_id and hr.emoji = r.emoji
     where p.standing
       and r.n - coalesce(hr.n, 0) > 0
  ),
  reactions as (
    select rc.post_id,
           jsonb_agg(jsonb_build_object('emoji', rc.emoji, 'count', rc.count)
                     order by rc.count desc, rc.emoji) as counts
      from reaction_counts rc
     group by rc.post_id
  )
  select p.id,
         greatest(coalesce(e.likes, 0) - coalesce(hl.n, 0), 0),
         exists (select 1 from public.chat_post_likes l
                  where l.post_id = p.id and l.member_id = (select id from me)),
         coalesce(rx.counts, '[]'::jsonb),
         case when p.standing then coalesce((
           select jsonb_agg(x.emoji)
             from public.chat_post_reactions x
            where x.target_id = p.id and x.member_id = (select id from me)
              and x.emoji is not null), '[]'::jsonb)
         else '[]'::jsonb end
    from posts p
    left join private.chat_post_engagement e on e.post_id = p.id
    left join hidden_likes hl on hl.post_id = p.id
    left join reactions rx on rx.post_id = p.id;
$$;

revoke all on function private.home_post_engagement(uuid[]) from public, anon;
grant execute on function private.home_post_engagement(uuid[]) to authenticated;

-- 20261210030000's ranking, reading the opening, its boost and its votes from
-- the shared totals; the 4 hour lift is still counted live, and only for
-- openings voted on in the last 4 hours.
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
           case when not o.first_removed then o.first_post_id end as opening_id,
           case when not o.first_removed then e.boosted_at end as boosted_at,
           not o.first_removed and e.last_voted_at > now() - interval '4 hours' as recent
      from candidates c
      left join private.chat_topic_openings o on o.topic_id = c.id
      left join private.chat_post_engagement e on e.post_id = o.first_post_id
  ),
  opening_likes as (
    select l.post_id, count(*) as cnt
      from public.chat_post_likes l
      join openings o on o.opening_id = l.post_id and o.recent
     where l.member_id is distinct from o.author_id
       and l.liked_at > now() - interval '4 hours'
     group by l.post_id
  ),
  opening_downs as (
    select d.post_id, count(*) as cnt
      from public.chat_post_downvotes d
      join openings o on o.opening_id = d.post_id and o.recent
     where d.downvoted_at > now() - interval '4 hours'
     group by d.post_id
  ),
  ranked as materialized (
    select o.topic_id as id, o.last_post_at,
           (extract(epoch from greatest(o.last_post_at, o.boosted_at)) / 3600.0
            + 4 * least(greatest(coalesce(ol.cnt, 0) - coalesce(od.cnt, 0), 0), 12))::double precision as rank
      from openings o
      left join opening_likes ol on ol.post_id = o.opening_id
      left join opening_downs od on od.post_id = o.opening_id
     order by rank desc, o.last_post_at desc, o.topic_id desc
     limit least(greatest(coalesce(max_rows, 40), 1), 100)
  ),
  scored as materialized (
    select r.id as topic_id, p.id, p.created_at, p.author_id,
           coalesce(e.likes - e.downvotes, 0)::integer as score,
           false as unread
      from ranked r
      cross join me
      join private.chat_topic_openings opening on opening.topic_id = r.id
      join public.chat_posts p on p.topic_id = r.id
      left join private.chat_post_engagement e on e.post_id = p.id
     where p.removed_at is null
       and (p.reply_to is null or p.reply_to = opening.first_post_id)
       and p.id <> opening.first_post_id
       and not coalesce(p.author_id = any(me.hidden), false)
       and not (p.anonymous and p.id = any(me.hidden_anon_posts))
       and coalesce(e.likes - e.downvotes, 0) >= 0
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
