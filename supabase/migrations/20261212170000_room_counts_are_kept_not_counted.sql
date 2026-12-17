-- ============================================================================
-- A room's counts are kept as things happen, not counted on every read
-- ============================================================================
-- 20261212150000 made chat_room_stats read each table once, but it still read
-- every topic, post, read, post view, like and reaction in the club each time
-- the rooms list was opened. Here the counts are kept up to date by triggers
-- as members post, join, read, view, like and react, and the view only adds up
-- what was kept.
--
-- What is kept:
--   * private.chat_room_stat_shards: for each room, eight rows of running
--     totals (topics, posts standing, members, questions, replies, views). A
--     write adds to the row of its own database connection
--     (pg_backend_pid() % 8), so members viewing the same busy room at once
--     do not queue on one row; the view sums the eight.
--   * private.chat_topic_seen: one row for each topic and member who saw it,
--     however they did (a read, a post view, a like, a reaction), the
--     topic's author included. A view is counted when a pair first appears
--     and uncounted when the last thing behind it goes, so seeing a post a
--     second time, or a second post of the same topic, writes nothing to the
--     totals. A pair is counted when its member is not the topic's author
--     ("is distinct from", so an anonymous topic's views count, as before).
--
-- Nothing a reader sees changes:
--   * the same eight columns, in the same order, of the same types;
--   * the same numbers as 20261212150000, kept exact through posting,
--     removing and restoring replies, deleting posts and topics, moving a
--     topic to another room, moving a post, a topic losing its author when a
--     member is deleted, members joining and leaving, and taking back a like
--     or reaction;
--   * last_activity_at is still read live, the newest last_post_at of the
--     room's topics, one index probe (chat_topics_room_activity_idx);
--   * the same gate, public.chat_room_is_readable(r.id), read live on every
--     read, and the same security_barrier, so a closed room is in nobody's
--     list but an administrator's. Counts and never names.
-- "create or replace view" keeps the view's owner and grants. The two new
-- tables are in private, with row level security on and no grants, so the
-- API cannot reach them; only the view (as its owner) and the triggers
-- (security definer) read and write them.
--
-- Concurrency: a change that only adds a pair (a first read, view, like or
-- reaction of a topic) takes a shared advisory lock on the topic, so viewers
-- never wait on each other. A change that can take a pair away or move
-- counts between rooms or authors (taking back a like, deleting a post or a
-- topic, moving a topic, changing its author) takes that lock exclusively and
-- then recounts what it touched, so it sees every addition that committed
-- before it and every later addition sees its result.
--
-- Probe: supabase/tests/room-counts.sql (unchanged numbers).
-- Undo:  supabase/undo/20261212170000.sql.
-- ============================================================================

-- Nothing writes to the counted tables while the triggers are put on and the
-- totals worked out, so no write falls between the two.
-- In a DO block because the Supabase CLI applies a file without BEGIN, where a
-- bare LOCK TABLE is refused; the lock still lasts until the file commits.
do $$ begin
  lock table public.chat_rooms, public.chat_topics, public.chat_posts,
             public.chat_room_members, public.chat_topic_reads,
             public.chat_post_views, public.chat_post_likes,
             public.chat_post_reactions
    in share row exclusive mode;
end $$;

-- ----------------------------------------------------------------------------
-- 1. Where the counts are kept
-- ----------------------------------------------------------------------------

create table private.chat_room_stat_shards (
  room_id        text     not null references public.chat_rooms (id) on delete cascade,
  shard          smallint not null check (shard between 0 and 7),
  topic_count    bigint   not null default 0,
  post_count     bigint   not null default 0,
  member_count   bigint   not null default 0,
  question_count bigint   not null default 0,
  reply_count    bigint   not null default 0,
  view_count     bigint   not null default 0,
  primary key (room_id, shard)
);
alter table private.chat_room_stat_shards enable row level security;
revoke all on private.chat_room_stat_shards from public, anon, authenticated, service_role;
comment on table private.chat_room_stat_shards is
  'Running totals behind public.chat_room_stats, eight rows a room so writers do not queue on one. Summed by the view. 20261212170000.';

create table private.chat_topic_seen (
  topic_id  uuid not null references public.chat_topics (id) on delete cascade,
  member_id uuid not null,
  primary key (topic_id, member_id)
);
alter table private.chat_topic_seen enable row level security;
revoke all on private.chat_topic_seen from public, anon, authenticated, service_role;
comment on table private.chat_topic_seen is
  'Each topic and member who saw it, however they did (read, post view, like, reaction), its author included. Behind chat_room_stats.view_count. 20261212170000.';

-- ----------------------------------------------------------------------------
-- 2. Helpers
-- ----------------------------------------------------------------------------

-- The row of a room's totals this connection adds to.
create function private.chat_room_stat_shard()
returns smallint
language sql
stable
set search_path = ''
as $$
  select (pg_catalog.pg_backend_pid() % 8)::smallint;
$$;

-- Adds to rooms' totals. The arrays line up; a missing one counts 0. Rooms
-- are added to in order, so two writers never wait on each other in a ring;
-- a room being deleted is left alone (its rows go with it).
create function private.chat_room_stats_add(
  p_rooms     text[],
  p_topics    bigint[] default null,
  p_posts     bigint[] default null,
  p_members   bigint[] default null,
  p_questions bigint[] default null,
  p_replies   bigint[] default null,
  p_views     bigint[] default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  insert into private.chat_room_stat_shards as s
    (room_id, shard, topic_count, post_count, member_count, question_count, reply_count, view_count)
  select d.room_id, private.chat_room_stat_shard(), d.t, d.p, d.m, d.q, d.r, d.v
    from (
      select x.room_id,
             sum(coalesce(x.t, 0))::bigint as t,
             sum(coalesce(x.p, 0))::bigint as p,
             sum(coalesce(x.m, 0))::bigint as m,
             sum(coalesce(x.q, 0))::bigint as q,
             sum(coalesce(x.r, 0))::bigint as r,
             sum(coalesce(x.v, 0))::bigint as v
        from unnest(p_rooms, p_topics, p_posts, p_members, p_questions, p_replies, p_views)
             as x(room_id, t, p, m, q, r, v)
       where x.room_id is not null
       group by x.room_id
    ) d
   where not (d.t = 0 and d.p = 0 and d.m = 0 and d.q = 0 and d.r = 0 and d.v = 0)
     and exists (select 1 from public.chat_rooms r where r.id = d.room_id)
   order by d.room_id
  on conflict (room_id, shard) do update set
    topic_count    = s.topic_count    + excluded.topic_count,
    post_count     = s.post_count     + excluded.post_count,
    member_count   = s.member_count   + excluded.member_count,
    question_count = s.question_count + excluded.question_count,
    reply_count    = s.reply_count    + excluded.reply_count,
    view_count     = s.view_count     + excluded.view_count;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Holds topics against moves and recounts until the transaction ends: shared
-- for a change that only adds, exclusive for one that recounts. In the order
-- of the lock keys, so two holders never wait on each other in a ring.
create function private.chat_topic_stats_lock(p_topics uuid[], p_exclusive boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_exclusive then
    perform pg_catalog.pg_advisory_xact_lock(20261212, k.key)
       from (select distinct pg_catalog.hashtext(t::text) as key
               from unnest(p_topics) as t where t is not null) k
      order by k.key;
  else
    perform pg_catalog.pg_advisory_xact_lock_shared(20261212, k.key)
       from (select distinct pg_catalog.hashtext(t::text) as key
               from unnest(p_topics) as t where t is not null) k
      order by k.key;
  end if;
end;
$$;

-- Whether a member saw a topic, however they did: the four ways
-- chat_room_stats has always counted.
create function private.chat_topic_seen_by(p_topic uuid, p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.chat_topic_reads r
                  where r.topic_id = p_topic and r.member_id = p_member)
      or exists (select 1 from public.chat_post_views s
                   join public.chat_posts p on p.id = s.post_id
                  where p.topic_id = p_topic and s.member_id = p_member)
      or exists (select 1 from public.chat_post_likes l
                   join public.chat_posts p on p.id = l.post_id
                  where p.topic_id = p_topic and l.member_id = p_member)
      or exists (select 1 from public.chat_post_reactions x
                   join public.chat_posts p on p.id = x.target_id
                  where p.topic_id = p_topic and x.member_id = p_member);
$$;

-- How many of a topic's pairs count as views: all but its author's.
create function private.chat_topic_view_count(p_topic uuid, p_author uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::bigint
    from private.chat_topic_seen s
   where s.topic_id = p_topic and s.member_id is distinct from p_author;
$$;

-- How many of a topic's posts stand (are not removed).
create function private.chat_topic_standing_posts(p_topic uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::bigint
    from public.chat_posts p
   where p.topic_id = p_topic and p.removed_at is null;
$$;

-- Pairs that were just seen (a read, view, like or reaction added). A pair
-- already there writes nothing.
create function private.chat_topic_seen_add(p_topics uuid[], p_members uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if coalesce(cardinality(p_topics), 0) = 0 then
    return;
  end if;
  perform private.chat_topic_stats_lock(p_topics, false);

  with c as (
    select distinct x.topic_id, x.member_id
      from unnest(p_topics, p_members) as x(topic_id, member_id)
     where x.topic_id is not null and x.member_id is not null
  ),
  added as (
    insert into private.chat_topic_seen as s (topic_id, member_id)
    select c.topic_id, c.member_id
      from c
     where exists (select 1 from public.chat_topics t where t.id = c.topic_id)
     order by c.topic_id, c.member_id
    on conflict (topic_id, member_id) do nothing
    returning s.topic_id, s.member_id
  ),
  d as (
    select t.room_id, count(*)::bigint as views
      from added a
      join public.chat_topics t on t.id = a.topic_id
     where a.member_id is distinct from t.author_id
     group by t.room_id
  )
  select private.chat_room_stats_add(array_agg(d.room_id), p_views => array_agg(d.views))
    into n
    from d;
end;
$$;

-- Pairs that may have gone or come: each is checked against what is there now
-- and taken away or put in, the views with it.
create function private.chat_topic_seen_settle(p_topics uuid[], p_members uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if coalesce(cardinality(p_topics), 0) = 0 then
    return;
  end if;
  perform private.chat_topic_stats_lock(p_topics, true);

  -- Gone: nothing is left behind the pair.
  with c as (
    select distinct x.topic_id, x.member_id
      from unnest(p_topics, p_members) as x(topic_id, member_id)
     where x.topic_id is not null and x.member_id is not null
  ),
  gone as (
    delete from private.chat_topic_seen s
     using c
     where s.topic_id = c.topic_id and s.member_id = c.member_id
       and not private.chat_topic_seen_by(s.topic_id, s.member_id)
    returning s.topic_id, s.member_id
  ),
  d as (
    select t.room_id, -count(*)::bigint as views
      from gone g
      join public.chat_topics t on t.id = g.topic_id
     where g.member_id is distinct from t.author_id
     group by t.room_id
  )
  select private.chat_room_stats_add(array_agg(d.room_id), p_views => array_agg(d.views))
    into n
    from d;

  -- Come: something is behind a pair that is not there (a moved post).
  with c as (
    select distinct x.topic_id, x.member_id
      from unnest(p_topics, p_members) as x(topic_id, member_id)
     where x.topic_id is not null and x.member_id is not null
  ),
  added as (
    insert into private.chat_topic_seen as s (topic_id, member_id)
    select c.topic_id, c.member_id
      from c
     where exists (select 1 from public.chat_topics t where t.id = c.topic_id)
       and private.chat_topic_seen_by(c.topic_id, c.member_id)
     order by c.topic_id, c.member_id
    on conflict (topic_id, member_id) do nothing
    returning s.topic_id, s.member_id
  ),
  d as (
    select t.room_id, count(*)::bigint as views
      from added a
      join public.chat_topics t on t.id = a.topic_id
     where a.member_id is distinct from t.author_id
     group by t.room_id
  )
  select private.chat_room_stats_add(array_agg(d.room_id), p_views => array_agg(d.views))
    into n
    from d;
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Topics
-- ----------------------------------------------------------------------------

create function private.chat_room_stats_topic_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.chat_room_stats_add(
    array[new.room_id],
    p_topics    => array[1::bigint],
    p_questions => array[case when new.is_question then 1 else 0 end::bigint],
    p_replies   => array[new.reply_count::bigint]);
  return null;
end;
$$;

create function private.chat_room_stats_topic_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  posts bigint;
begin
  if old.room_id is distinct from new.room_id or old.author_id is distinct from new.author_id then
    -- The whole topic leaves its old room (as its old author's) and comes to
    -- its new one (as its new author's), counted after every change to it
    -- that committed first.
    perform private.chat_topic_stats_lock(array[new.id], true);
    posts := private.chat_topic_standing_posts(new.id);
    perform private.chat_room_stats_add(
      array[old.room_id, new.room_id],
      p_topics    => array[-1, 1]::bigint[],
      p_posts     => array[-posts, posts],
      p_questions => array[-(case when old.is_question then 1 else 0 end),
                            case when new.is_question then 1 else 0 end]::bigint[],
      p_replies   => array[-old.reply_count, new.reply_count]::bigint[],
      p_views     => array[-private.chat_topic_view_count(new.id, old.author_id),
                            private.chat_topic_view_count(new.id, new.author_id)]);
  else
    perform private.chat_room_stats_add(
      array[new.room_id],
      p_questions => array[(case when new.is_question then 1 else 0 end)
                         - (case when old.is_question then 1 else 0 end)]::bigint[],
      p_replies   => array[new.reply_count - old.reply_count]::bigint[]);
  end if;
  return null;
end;
$$;

-- Before the topic goes, while its posts and pairs are still there to count;
-- what goes with it afterwards finds no topic and leaves the totals alone.
create function private.chat_room_stats_topic_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.chat_topic_stats_lock(array[old.id], true);
  perform private.chat_room_stats_add(
    array[old.room_id],
    p_topics    => array[-1::bigint],
    p_posts     => array[-private.chat_topic_standing_posts(old.id)],
    p_questions => array[-(case when old.is_question then 1 else 0 end)::bigint],
    p_replies   => array[-old.reply_count::bigint],
    p_views     => array[-private.chat_topic_view_count(old.id, old.author_id)]);
  return old;
end;
$$;

create trigger chat_topics_room_stats_added
  after insert on public.chat_topics
  for each row execute function private.chat_room_stats_topic_added();

create trigger chat_topics_room_stats_changed
  after update of room_id, author_id, is_question, reply_count on public.chat_topics
  for each row
  when (old.room_id is distinct from new.room_id
        or old.author_id is distinct from new.author_id
        or old.is_question is distinct from new.is_question
        or old.reply_count is distinct from new.reply_count)
  execute function private.chat_room_stats_topic_changed();

create trigger chat_topics_room_stats_removed
  before delete on public.chat_topics
  for each row execute function private.chat_room_stats_topic_removed();

-- ----------------------------------------------------------------------------
-- 4. Posts
-- ----------------------------------------------------------------------------

create function private.chat_room_stats_post_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.chat_topic_stats_lock(array[new.topic_id], false);
  perform private.chat_room_stats_add(
    array[(select t.room_id from public.chat_topics t where t.id = new.topic_id)],
    p_posts => array[1::bigint]);
  return null;
end;
$$;

create function private.chat_room_stats_post_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  tps uuid[];
  mbs uuid[];
begin
  if old.topic_id is distinct from new.topic_id then
    -- A moved post takes its standing and its viewers with it.
    perform private.chat_topic_stats_lock(array[old.topic_id, new.topic_id], true);
    perform private.chat_room_stats_add(
      array[(select t.room_id from public.chat_topics t where t.id = old.topic_id),
            (select t.room_id from public.chat_topics t where t.id = new.topic_id)],
      p_posts => array[-(case when old.removed_at is null then 1 else 0 end),
                         case when new.removed_at is null then 1 else 0 end]::bigint[]);
    select array_agg(w.topic_id), array_agg(m.member_id)
      into tps, mbs
      from (select s.member_id from public.chat_post_views s where s.post_id = new.id
            union select l.member_id from public.chat_post_likes l where l.post_id = new.id
            union select x.member_id from public.chat_post_reactions x where x.target_id = new.id) m
     cross join (values (old.topic_id), (new.topic_id)) as w(topic_id);
    perform private.chat_topic_seen_settle(tps, mbs);
  else
    -- Removed or restored.
    perform private.chat_topic_stats_lock(array[new.topic_id], false);
    perform private.chat_room_stats_add(
      array[(select t.room_id from public.chat_topics t where t.id = new.topic_id)],
      p_posts => array[(case when new.removed_at is null then 1 else 0 end)
                     - (case when old.removed_at is null then 1 else 0 end)]::bigint[]);
  end if;
  return null;
end;
$$;

-- After the statement, when what hung on the posts (views, likes, reactions)
-- has gone with them: posts whose topic went too were counted out with it.
create function private.chat_room_stats_posts_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  topics uuid[];
  tps uuid[];
  mbs uuid[];
begin
  select array_agg(distinct o.topic_id) into topics
    from old_posts o
   where exists (select 1 from public.chat_topics t where t.id = o.topic_id);
  if topics is null then
    return null;
  end if;
  perform private.chat_topic_stats_lock(topics, true);

  perform private.chat_room_stats_add(array_agg(d.room_id), p_posts => array_agg(d.posts))
     from (select t.room_id, -count(*)::bigint as posts
             from old_posts o
             join public.chat_topics t on t.id = o.topic_id
            where o.removed_at is null
            group by t.room_id) d;

  select array_agg(s.topic_id), array_agg(s.member_id)
    into tps, mbs
    from private.chat_topic_seen s
   where s.topic_id = any (topics);
  perform private.chat_topic_seen_settle(tps, mbs);
  return null;
end;
$$;

create trigger chat_posts_room_stats_added
  after insert on public.chat_posts
  for each row
  when (new.removed_at is null)
  execute function private.chat_room_stats_post_added();

create trigger chat_posts_room_stats_changed
  after update of topic_id, removed_at on public.chat_posts
  for each row
  when (old.topic_id is distinct from new.topic_id
        or (old.removed_at is null) is distinct from (new.removed_at is null))
  execute function private.chat_room_stats_post_changed();

create trigger chat_posts_room_stats_removed
  after delete on public.chat_posts
  referencing old table as old_posts
  for each statement execute function private.chat_room_stats_posts_removed();

-- ----------------------------------------------------------------------------
-- 5. Members of a room
-- ----------------------------------------------------------------------------

create function private.chat_room_stats_room_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.chat_room_stats_add(array[new.room_id], p_members => array[1::bigint]);
  elsif tg_op = 'DELETE' then
    perform private.chat_room_stats_add(array[old.room_id], p_members => array[-1::bigint]);
  else
    perform private.chat_room_stats_add(array[old.room_id, new.room_id],
                                        p_members => array[-1, 1]::bigint[]);
  end if;
  return null;
end;
$$;

create trigger chat_room_members_room_stats
  after insert or delete on public.chat_room_members
  for each row execute function private.chat_room_stats_room_member();

create trigger chat_room_members_room_stats_moved
  after update of room_id on public.chat_room_members
  for each row
  when (old.room_id is distinct from new.room_id)
  execute function private.chat_room_stats_room_member();

-- ----------------------------------------------------------------------------
-- 6. Reads, post views, likes and reactions: who saw a topic
-- ----------------------------------------------------------------------------
-- Added rows only add pairs. Taken rows are checked: the pair goes when
-- nothing else is behind it. A row whose post has gone (it went with its
-- post or topic) is settled by the post's or topic's own trigger.

create function private.chat_room_stats_reads_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  tps uuid[];
  mbs uuid[];
begin
  select array_agg(n.topic_id), array_agg(n.member_id) into tps, mbs from new_marks n;
  perform private.chat_topic_seen_add(tps, mbs);
  return null;
end;
$$;

create function private.chat_room_stats_reads_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  tps uuid[];
  mbs uuid[];
begin
  select array_agg(o.topic_id), array_agg(o.member_id) into tps, mbs
    from old_marks o
   where exists (select 1 from public.chat_topics t where t.id = o.topic_id);
  perform private.chat_topic_seen_settle(tps, mbs);
  return null;
end;
$$;

create function private.chat_room_stats_reads_moved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.chat_topic_seen_settle(array[old.topic_id, new.topic_id],
                                         array[old.member_id, new.member_id]);
  return null;
end;
$$;

-- Post views and likes: a post and a member.
create function private.chat_room_stats_post_marks_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  tps uuid[];
  mbs uuid[];
begin
  select array_agg(p.topic_id), array_agg(n.member_id) into tps, mbs
    from new_marks n
    join public.chat_posts p on p.id = n.post_id;
  perform private.chat_topic_seen_add(tps, mbs);
  return null;
end;
$$;

create function private.chat_room_stats_post_marks_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  tps uuid[];
  mbs uuid[];
begin
  select array_agg(p.topic_id), array_agg(o.member_id) into tps, mbs
    from old_marks o
    join public.chat_posts p on p.id = o.post_id;
  perform private.chat_topic_seen_settle(tps, mbs);
  return null;
end;
$$;

create function private.chat_room_stats_post_marks_moved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.chat_topic_seen_settle(
    array[(select p.topic_id from public.chat_posts p where p.id = old.post_id),
          (select p.topic_id from public.chat_posts p where p.id = new.post_id)],
    array[old.member_id, new.member_id]);
  return null;
end;
$$;

-- Reactions: a post (target_id) and a member.
create function private.chat_room_stats_reactions_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  tps uuid[];
  mbs uuid[];
begin
  select array_agg(p.topic_id), array_agg(n.member_id) into tps, mbs
    from new_marks n
    join public.chat_posts p on p.id = n.target_id;
  perform private.chat_topic_seen_add(tps, mbs);
  return null;
end;
$$;

create function private.chat_room_stats_reactions_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  tps uuid[];
  mbs uuid[];
begin
  select array_agg(p.topic_id), array_agg(o.member_id) into tps, mbs
    from old_marks o
    join public.chat_posts p on p.id = o.target_id;
  perform private.chat_topic_seen_settle(tps, mbs);
  return null;
end;
$$;

create function private.chat_room_stats_reactions_moved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.chat_topic_seen_settle(
    array[(select p.topic_id from public.chat_posts p where p.id = old.target_id),
          (select p.topic_id from public.chat_posts p where p.id = new.target_id)],
    array[old.member_id, new.member_id]);
  return null;
end;
$$;

create trigger chat_topic_reads_room_stats_added
  after insert on public.chat_topic_reads
  referencing new table as new_marks
  for each statement execute function private.chat_room_stats_reads_added();
create trigger chat_topic_reads_room_stats_removed
  after delete on public.chat_topic_reads
  referencing old table as old_marks
  for each statement execute function private.chat_room_stats_reads_removed();
-- Not on last_read_at: a read moved forward changes nothing here.
create trigger chat_topic_reads_room_stats_moved
  after update of topic_id, member_id on public.chat_topic_reads
  for each row
  when (old.topic_id is distinct from new.topic_id or old.member_id is distinct from new.member_id)
  execute function private.chat_room_stats_reads_moved();

create trigger chat_post_views_room_stats_added
  after insert on public.chat_post_views
  referencing new table as new_marks
  for each statement execute function private.chat_room_stats_post_marks_added();
create trigger chat_post_views_room_stats_removed
  after delete on public.chat_post_views
  referencing old table as old_marks
  for each statement execute function private.chat_room_stats_post_marks_removed();
create trigger chat_post_views_room_stats_moved
  after update of post_id, member_id on public.chat_post_views
  for each row
  when (old.post_id is distinct from new.post_id or old.member_id is distinct from new.member_id)
  execute function private.chat_room_stats_post_marks_moved();

create trigger chat_post_likes_room_stats_added
  after insert on public.chat_post_likes
  referencing new table as new_marks
  for each statement execute function private.chat_room_stats_post_marks_added();
create trigger chat_post_likes_room_stats_removed
  after delete on public.chat_post_likes
  referencing old table as old_marks
  for each statement execute function private.chat_room_stats_post_marks_removed();
create trigger chat_post_likes_room_stats_moved
  after update of post_id, member_id on public.chat_post_likes
  for each row
  when (old.post_id is distinct from new.post_id or old.member_id is distinct from new.member_id)
  execute function private.chat_room_stats_post_marks_moved();

create trigger chat_post_reactions_room_stats_added
  after insert on public.chat_post_reactions
  referencing new table as new_marks
  for each statement execute function private.chat_room_stats_reactions_added();
create trigger chat_post_reactions_room_stats_removed
  after delete on public.chat_post_reactions
  referencing old table as old_marks
  for each statement execute function private.chat_room_stats_reactions_removed();
-- Not on emoji: changing a reaction changes nothing here.
create trigger chat_post_reactions_room_stats_moved
  after update of target_id, member_id on public.chat_post_reactions
  for each row
  when (old.target_id is distinct from new.target_id or old.member_id is distinct from new.member_id)
  execute function private.chat_room_stats_reactions_moved();

-- Only the triggers and the functions above call these.
revoke all on function private.chat_room_stat_shard() from public, anon, authenticated;
revoke all on function private.chat_room_stats_add(text[], bigint[], bigint[], bigint[], bigint[], bigint[], bigint[]) from public, anon, authenticated;
revoke all on function private.chat_topic_stats_lock(uuid[], boolean) from public, anon, authenticated;
revoke all on function private.chat_topic_seen_by(uuid, uuid) from public, anon, authenticated;
revoke all on function private.chat_topic_view_count(uuid, uuid) from public, anon, authenticated;
revoke all on function private.chat_topic_standing_posts(uuid) from public, anon, authenticated;
revoke all on function private.chat_topic_seen_add(uuid[], uuid[]) from public, anon, authenticated;
revoke all on function private.chat_topic_seen_settle(uuid[], uuid[]) from public, anon, authenticated;
revoke all on function private.chat_room_stats_topic_added() from public, anon, authenticated;
revoke all on function private.chat_room_stats_topic_changed() from public, anon, authenticated;
revoke all on function private.chat_room_stats_topic_removed() from public, anon, authenticated;
revoke all on function private.chat_room_stats_post_added() from public, anon, authenticated;
revoke all on function private.chat_room_stats_post_changed() from public, anon, authenticated;
revoke all on function private.chat_room_stats_posts_removed() from public, anon, authenticated;
revoke all on function private.chat_room_stats_room_member() from public, anon, authenticated;
revoke all on function private.chat_room_stats_reads_added() from public, anon, authenticated;
revoke all on function private.chat_room_stats_reads_removed() from public, anon, authenticated;
revoke all on function private.chat_room_stats_reads_moved() from public, anon, authenticated;
revoke all on function private.chat_room_stats_post_marks_added() from public, anon, authenticated;
revoke all on function private.chat_room_stats_post_marks_removed() from public, anon, authenticated;
revoke all on function private.chat_room_stats_post_marks_moved() from public, anon, authenticated;
revoke all on function private.chat_room_stats_reactions_added() from public, anon, authenticated;
revoke all on function private.chat_room_stats_reactions_removed() from public, anon, authenticated;
revoke all on function private.chat_room_stats_reactions_moved() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 7. The totals as they stand, once
-- ----------------------------------------------------------------------------

insert into private.chat_topic_seen (topic_id, member_id)
select tr.topic_id, tr.member_id from public.chat_topic_reads tr
union
select p.topic_id, s.member_id
  from public.chat_post_views s join public.chat_posts p on p.id = s.post_id
union
select p.topic_id, l.member_id
  from public.chat_post_likes l join public.chat_posts p on p.id = l.post_id
union
select p.topic_id, x.member_id
  from public.chat_post_reactions x join public.chat_posts p on p.id = x.target_id;

insert into private.chat_room_stat_shards
  (room_id, shard, topic_count, post_count, member_count, question_count, reply_count, view_count)
select r.id, 0,
       coalesce(tc.topic_count, 0),
       coalesce(pc.post_count, 0),
       coalesce(mc.member_count, 0),
       coalesce(tc.question_count, 0),
       coalesce(tc.reply_count, 0),
       coalesce(vc.view_count, 0)
  from public.chat_rooms r
  left join (
    select t.room_id,
           count(*) as topic_count,
           count(*) filter (where t.is_question) as question_count,
           sum(t.reply_count) as reply_count
      from public.chat_topics t
     group by t.room_id
  ) tc on tc.room_id = r.id
  left join (
    select t.room_id, count(*) as post_count
      from public.chat_posts p
      join public.chat_topics t on t.id = p.topic_id
     where p.removed_at is null
     group by t.room_id
  ) pc on pc.room_id = r.id
  left join (
    select m.room_id, count(*) as member_count
      from public.chat_room_members m
     group by m.room_id
  ) mc on mc.room_id = r.id
  left join (
    select t.room_id, count(*) as view_count
      from private.chat_topic_seen s
      join public.chat_topics t on t.id = s.topic_id
     where s.member_id is distinct from t.author_id
     group by t.room_id
  ) vc on vc.room_id = r.id;

-- ----------------------------------------------------------------------------
-- 8. The view adds up what was kept
-- ----------------------------------------------------------------------------

create or replace view public.chat_room_stats with (security_barrier = true) as
select
  r.id as room_id,
  coalesce(k.topic_count, 0)::bigint as topic_count,
  coalesce(k.post_count, 0)::bigint as post_count,
  coalesce(k.member_count, 0)::bigint as member_count,
  coalesce(k.question_count, 0)::bigint as question_count,
  coalesce(k.reply_count, 0)::bigint as reply_count,
  coalesce(k.view_count, 0)::bigint as view_count,
  a.last_activity_at
from public.chat_rooms r
left join lateral (
  select sum(s.topic_count) as topic_count,
         sum(s.post_count) as post_count,
         sum(s.member_count) as member_count,
         sum(s.question_count) as question_count,
         sum(s.reply_count) as reply_count,
         sum(s.view_count) as view_count
    from private.chat_room_stat_shards s
   where s.room_id = r.id
) k on true
left join lateral (
  select max(t.last_post_at) as last_activity_at
    from public.chat_topics t
   where t.room_id = r.id
) a on true
-- The view's own gate; see 20260918050000.
where public.chat_room_is_readable(r.id);

comment on view public.chat_room_stats is
  'Counts for each room its reader may see: posts (topic_count), questions, replies, views and the last activity. Never names. Kept by triggers in private.chat_room_stat_shards and private.chat_topic_seen. See 20261118170000, 20261212150000 and 20261212170000.';
