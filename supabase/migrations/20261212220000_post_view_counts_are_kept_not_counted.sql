-- ============================================================================
-- A post's view count is kept as members see it, not counted on every read
-- ============================================================================
-- chat_post_view_counts(post_ids) counted, for every post asked about, the
-- distinct members behind four kinds of rows: a read of the post's topic at or
-- after the post was written, a post view, a like and a reaction. Home and the
-- conversations ask for it on every card, so each call read all four tables
-- for every post. Here the count is kept by triggers, the same way
-- 20261212170000 keeps a room's counts, and the function only adds it up.
--
-- What is kept:
--   * private.chat_post_seen: one row for each post and member who saw it,
--     however they did (a read of its topic at or after it was written, a post
--     view, a like, a reaction), its author included. A pair is written when
--     it first appears and taken away when the last thing behind it goes, so
--     seeing a post again writes nothing to the counts.
--   * private.chat_post_view_shards: for each post, up to eight rows of
--     running counts. A write adds to the row of its own database connection
--     (pg_backend_pid() % 8), so members seeing the same post at once do not
--     queue on one row; the function sums them.
--   A pair counts when its member is not the post's author ("is distinct
--   from", so a post without an author counts everyone, as before).
--
-- Nothing a reader sees changes:
--   * the same function, arguments, columns, types and grants;
--   * the same posts: only those asked for that stand (not removed) in a room
--     the caller may read, public.chat_room_is_readable, checked live on every
--     call, as before; counts and never names;
--   * the same numbers, kept exact through reads moving forward or back,
--     first reads, taking back a view, like or reaction, a post moved to
--     another topic or re-dated, a post losing its author when a member is
--     deleted, and members being deleted. A removed post keeps its count up to
--     date, so restoring it shows the right number.
-- Deleting a post or topic takes its pairs and counts with it (foreign keys,
-- on delete cascade); rows that went with them find no post and change
-- nothing.
--
-- The two tables are in private, with row level security on and no grants, so
-- the API cannot reach them; only the function (as its owner) and the
-- triggers (security definer) read and write them.
--
-- Concurrency: locks are per topic, in their own advisory lock class
-- (20261222), taken in key order. A change that only adds pairs (a view, like
-- or reaction, a first read, a read moving forward) takes the lock shared, so
-- viewers never wait on each other. A change that can take a pair away or
-- shift counts (taking back a mark, a read moving back or going, a post
-- moved, re-dated or losing its author) takes it exclusively and recounts what
-- it touched, after every addition that committed before it. A new post takes
-- it exclusively too, so a read moving forward and a post written at the same
-- moment cannot both miss each other. Each table's triggers here are named to
-- fire before 20261212170000's, so this class is always taken first.
--
-- Undo: supabase/undo/20261212220000.sql.
-- ============================================================================

-- Nothing writes to the counted tables while the triggers are put on and the
-- counts worked out, so no write falls between the two.
-- In a DO block because the Supabase CLI applies a file without BEGIN, where a
-- bare LOCK TABLE is refused; the lock still lasts until the file commits.
do $$ begin
  lock table public.chat_posts, public.chat_topic_reads, public.chat_post_views,
             public.chat_post_likes, public.chat_post_reactions
    in share row exclusive mode;
end $$;

-- ----------------------------------------------------------------------------
-- 1. Where the counts are kept
-- ----------------------------------------------------------------------------

create table private.chat_post_seen (
  post_id   uuid not null references public.chat_posts (id) on delete cascade,
  member_id uuid not null,
  primary key (post_id, member_id)
);
alter table private.chat_post_seen enable row level security;
revoke all on private.chat_post_seen from public, anon, authenticated, service_role;
comment on table private.chat_post_seen is
  'Each post and member who saw it (a read of its topic at or after it was written, a post view, a like, a reaction), its author included. Behind public.chat_post_view_counts. 20261212220000.';

create table private.chat_post_view_shards (
  post_id    uuid     not null references public.chat_posts (id) on delete cascade,
  shard      smallint not null check (shard between 0 and 7),
  view_count bigint   not null default 0,
  primary key (post_id, shard)
);
alter table private.chat_post_view_shards enable row level security;
revoke all on private.chat_post_view_shards from public, anon, authenticated, service_role;
comment on table private.chat_post_view_shards is
  'Running view counts behind public.chat_post_view_counts, up to eight rows a post so writers do not queue on one. Summed by the function. 20261212220000.';

-- ----------------------------------------------------------------------------
-- 2. Helpers
-- ----------------------------------------------------------------------------

-- Holds topics until the transaction ends: shared for a change that only adds,
-- exclusive for one that recounts. In key order, so two holders never wait on
-- each other in a ring.
create function private.chat_post_views_lock(p_topics uuid[], p_exclusive boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_exclusive then
    perform pg_catalog.pg_advisory_xact_lock(20261222, k.key)
       from (select distinct pg_catalog.hashtext(t::text) as key
               from unnest(p_topics) as t where t is not null) k
      order by k.key;
  else
    perform pg_catalog.pg_advisory_xact_lock_shared(20261222, k.key)
       from (select distinct pg_catalog.hashtext(t::text) as key
               from unnest(p_topics) as t where t is not null) k
      order by k.key;
  end if;
end;
$$;

-- The same, for the topics the given posts are in now.
create function private.chat_post_views_lock_posts(p_posts uuid[], p_exclusive boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.chat_post_views_lock(
    array(select distinct p.topic_id from public.chat_posts p where p.id = any (p_posts)),
    p_exclusive);
end;
$$;

-- Adds to posts' counts. The arrays line up. Posts in order; a post that has
-- gone is left alone (its rows went with it).
create function private.chat_post_views_add(p_posts uuid[], p_deltas bigint[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  insert into private.chat_post_view_shards as s (post_id, shard, view_count)
  select d.post_id, (pg_catalog.pg_backend_pid() % 8)::smallint, d.v
    from (select x.post_id, sum(coalesce(x.v, 0))::bigint as v
            from unnest(p_posts, p_deltas) as x(post_id, v)
           where x.post_id is not null
           group by x.post_id) d
   where d.v <> 0
     and exists (select 1 from public.chat_posts p where p.id = d.post_id)
   order by d.post_id
  on conflict (post_id, shard) do update set
    view_count = s.view_count + excluded.view_count;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Whether a member saw a post, however they did: the four ways
-- chat_post_view_counts has always counted.
create function private.chat_post_seen_by(p_post uuid, p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.chat_posts p
                   join public.chat_topic_reads r
                     on r.topic_id = p.topic_id and r.member_id = p_member
                    and r.last_read_at >= p.created_at
                  where p.id = p_post)
      or exists (select 1 from public.chat_post_views s
                  where s.post_id = p_post and s.member_id = p_member)
      or exists (select 1 from public.chat_post_likes l
                  where l.post_id = p_post and l.member_id = p_member)
      or exists (select 1 from public.chat_post_reactions x
                  where x.target_id = p_post and x.member_id = p_member);
$$;

-- Pairs that were just seen. A pair already there writes nothing.
create function private.chat_post_seen_add(p_posts uuid[], p_members uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if coalesce(cardinality(p_posts), 0) = 0 then
    return;
  end if;
  perform private.chat_post_views_lock_posts(p_posts, false);

  with c as (
    select distinct x.post_id, x.member_id
      from unnest(p_posts, p_members) as x(post_id, member_id)
     where x.post_id is not null and x.member_id is not null
  ),
  added as (
    insert into private.chat_post_seen as s (post_id, member_id)
    select c.post_id, c.member_id
      from c
     where exists (select 1 from public.chat_posts p where p.id = c.post_id)
     order by c.post_id, c.member_id
    on conflict (post_id, member_id) do nothing
    returning s.post_id, s.member_id
  ),
  d as (
    select a.post_id, count(*)::bigint as views
      from added a
      join public.chat_posts p on p.id = a.post_id
     where a.member_id is distinct from p.author_id
     group by a.post_id
  )
  select private.chat_post_views_add(array_agg(d.post_id), array_agg(d.views))
    into n
    from d;
end;
$$;

-- Pairs that may have gone or come: each is checked against what is there now
-- and taken away or put in, the count with it.
create function private.chat_post_seen_settle(p_posts uuid[], p_members uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if coalesce(cardinality(p_posts), 0) = 0 then
    return;
  end if;
  perform private.chat_post_views_lock_posts(p_posts, true);

  -- Gone: nothing is left behind the pair.
  with c as (
    select distinct x.post_id, x.member_id
      from unnest(p_posts, p_members) as x(post_id, member_id)
     where x.post_id is not null and x.member_id is not null
  ),
  gone as (
    delete from private.chat_post_seen s
     using c
     where s.post_id = c.post_id and s.member_id = c.member_id
       and not private.chat_post_seen_by(s.post_id, s.member_id)
    returning s.post_id, s.member_id
  ),
  d as (
    select g.post_id, -count(*)::bigint as views
      from gone g
      join public.chat_posts p on p.id = g.post_id
     where g.member_id is distinct from p.author_id
     group by g.post_id
  )
  select private.chat_post_views_add(array_agg(d.post_id), array_agg(d.views))
    into n
    from d;

  -- Come: something is behind a pair that is not there (a moved post, a read
  -- that now reaches it).
  with c as (
    select distinct x.post_id, x.member_id
      from unnest(p_posts, p_members) as x(post_id, member_id)
     where x.post_id is not null and x.member_id is not null
  ),
  added as (
    insert into private.chat_post_seen as s (post_id, member_id)
    select c.post_id, c.member_id
      from c
     where exists (select 1 from public.chat_posts p where p.id = c.post_id)
       and private.chat_post_seen_by(c.post_id, c.member_id)
     order by c.post_id, c.member_id
    on conflict (post_id, member_id) do nothing
    returning s.post_id, s.member_id
  ),
  d as (
    select a.post_id, count(*)::bigint as views
      from added a
      join public.chat_posts p on p.id = a.post_id
     where a.member_id is distinct from p.author_id
     group by a.post_id
  )
  select private.chat_post_views_add(array_agg(d.post_id), array_agg(d.views))
    into n
    from d;
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Posts
-- ----------------------------------------------------------------------------

-- A new post is seen by every member whose read of its topic already reaches
-- it. Exclusive, so a read moving forward at the same moment either sees this
-- post or is seen by it.
create function private.chat_post_views_post_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  mbs uuid[];
begin
  -- chat_posts_bump_topic will take this row lock anyway. Votes take
  -- the rank lock before the views lock, so posts must do so too.
  perform 1 from public.chat_topics where id=new.topic_id for no key update;
  perform pg_advisory_xact_lock(186120,hashtext(new.topic_id::text));
  perform private.chat_post_views_lock(array[new.topic_id], true);
  select array_agg(r.member_id) into mbs
    from public.chat_topic_reads r
   where r.topic_id = new.topic_id and r.last_read_at >= new.created_at;
  if mbs is not null then
    perform private.chat_post_seen_add(array_fill(new.id, array[cardinality(mbs)]), mbs);
  end if;
  return null;
end;
$$;

create function private.chat_post_views_post_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  mbs uuid[];
  n integer;
begin
  perform private.chat_post_views_lock(array[old.topic_id, new.topic_id], true);

  if old.topic_id is distinct from new.topic_id or old.created_at is distinct from new.created_at then
    -- Who sees it by reading its topic may have changed: every pair it has,
    -- and every member who might have one now, is checked.
    select array_agg(m.member_id) into mbs
      from (select s.member_id from private.chat_post_seen s where s.post_id = new.id
            union select r.member_id from public.chat_topic_reads r
                   where r.topic_id = new.topic_id and r.last_read_at >= new.created_at
            union select v.member_id from public.chat_post_views v where v.post_id = new.id
            union select l.member_id from public.chat_post_likes l where l.post_id = new.id
            union select x.member_id from public.chat_post_reactions x where x.target_id = new.id) m;
    if mbs is not null then
      perform private.chat_post_seen_settle(array_fill(new.id, array[cardinality(mbs)]), mbs);
    end if;
  end if;

  if old.author_id is distinct from new.author_id then
    -- The pairs stay; which of them count changes.
    select private.chat_post_views_add(
             array[new.id],
             array[(select count(*) filter (where s.member_id is distinct from new.author_id)
                         - count(*) filter (where s.member_id is distinct from old.author_id)
                      from private.chat_post_seen s
                     where s.post_id = new.id)::bigint])
      into n;
  end if;
  return null;
end;
$$;

-- Take the topic lock before chat_posts_bump_topic touches a room shard.
create trigger chat_posts_a_post_views_added
  after insert on public.chat_posts
  for each row execute function private.chat_post_views_post_added();

create trigger chat_posts_post_views_changed
  after update of topic_id, created_at, author_id on public.chat_posts
  for each row
  when (old.topic_id is distinct from new.topic_id
        or old.created_at is distinct from new.created_at
        or old.author_id is distinct from new.author_id)
  execute function private.chat_post_views_post_changed();

-- ----------------------------------------------------------------------------
-- 4. Reads of a topic: every post written at or before the read
-- ----------------------------------------------------------------------------

create function private.chat_post_views_reads_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  pts uuid[];
  mbs uuid[];
begin
  -- Lock before discovering posts. Even an empty range must serialize
  -- with a concurrent insert, otherwise both writers could miss the pair.
  perform private.chat_post_views_lock(
    array(select topic_id from new_reads), false);
  select array_agg(p.id), array_agg(n.member_id) into pts, mbs
    from new_reads n
    join public.chat_posts p
      on p.topic_id = n.topic_id and p.created_at <= n.last_read_at;
  perform private.chat_post_seen_add(pts, mbs);
  return null;
end;
$$;

-- A topic that went took its posts, and their pairs, with it.
create function private.chat_post_views_reads_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  pts uuid[];
  mbs uuid[];
begin
  -- Lock before discovering posts. Even an empty range must serialize
  -- with a concurrent insert, otherwise both writers could miss the pair.
  perform private.chat_post_views_lock(
    array(select topic_id from old_reads), true);
  select array_agg(p.id), array_agg(o.member_id) into pts, mbs
    from old_reads o
    join public.chat_topics t on t.id = o.topic_id
    join public.chat_posts p
      on p.topic_id = o.topic_id and p.created_at <= o.last_read_at;
  perform private.chat_post_seen_settle(pts, mbs);
  return null;
end;
$$;

-- Only the posts between where a read was and where it is now change. Most
-- updates move a read forward past nothing new and write nothing.
create function private.chat_post_views_reads_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  pts uuid[];
  mbs uuid[];
begin
  -- Lock before discovering posts. Even an empty range must serialize
  -- with a concurrent insert, otherwise both writers could miss the pair.
  perform private.chat_post_views_lock(
    array(select topic_id from old_reads union all select topic_id from new_reads), exists (
      select 1 from old_reads o left join new_reads n using(topic_id,member_id)
       where n.topic_id is null or n.last_read_at<o.last_read_at
    ));
  -- Back, or gone from this topic and member: checked.
  select array_agg(p.id), array_agg(o.member_id) into pts, mbs
    from old_reads o
    left join new_reads n on n.topic_id = o.topic_id and n.member_id = o.member_id
    join public.chat_topics t on t.id = o.topic_id
    join public.chat_posts p
      on p.topic_id = o.topic_id and p.created_at <= o.last_read_at
   where n.topic_id is null or p.created_at > n.last_read_at;
  perform private.chat_post_seen_settle(pts, mbs);

  -- Forward, or new to this topic and member: added.
  select array_agg(p.id), array_agg(n.member_id) into pts, mbs
    from new_reads n
    left join old_reads o on o.topic_id = n.topic_id and o.member_id = n.member_id
    join public.chat_posts p
      on p.topic_id = n.topic_id and p.created_at <= n.last_read_at
   where o.topic_id is null or p.created_at > o.last_read_at;
  perform private.chat_post_seen_add(pts, mbs);
  return null;
end;
$$;

-- Named to fire before chat_topic_reads_room_stats_* (20261212170000). An
-- update trigger with transition tables cannot name columns, so it runs on
-- every update and finds nothing to do when no read moved.
create trigger chat_topic_reads_post_views_added
  after insert on public.chat_topic_reads
  referencing new table as new_reads
  for each statement execute function private.chat_post_views_reads_added();
create trigger chat_topic_reads_post_views_removed
  after delete on public.chat_topic_reads
  referencing old table as old_reads
  for each statement execute function private.chat_post_views_reads_removed();
create trigger chat_topic_reads_post_views_changed
  after update on public.chat_topic_reads
  referencing old table as old_reads new table as new_reads
  for each statement execute function private.chat_post_views_reads_changed();

-- ----------------------------------------------------------------------------
-- 5. Post views, likes and reactions: a post and a member
-- ----------------------------------------------------------------------------
-- Added rows only add pairs. Taken rows are checked: the pair goes when
-- nothing else is behind it. A row that went with its post changes nothing.

create function private.chat_post_views_marks_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  pts uuid[];
  mbs uuid[];
begin
  select array_agg(n.post_id), array_agg(n.member_id) into pts, mbs from new_marks n;
  perform private.chat_post_seen_add(pts, mbs);
  return null;
end;
$$;

create function private.chat_post_views_marks_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  pts uuid[];
  mbs uuid[];
begin
  select array_agg(o.post_id), array_agg(o.member_id) into pts, mbs
    from old_marks o
   where exists (select 1 from public.chat_posts p where p.id = o.post_id);
  perform private.chat_post_seen_settle(pts, mbs);
  return null;
end;
$$;

create function private.chat_post_views_marks_moved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.chat_post_seen_settle(array[old.post_id, new.post_id],
                                        array[old.member_id, new.member_id]);
  return null;
end;
$$;

-- Reactions name their post target_id.
create function private.chat_post_views_reactions_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  pts uuid[];
  mbs uuid[];
begin
  select array_agg(n.target_id), array_agg(n.member_id) into pts, mbs from new_marks n;
  perform private.chat_post_seen_add(pts, mbs);
  return null;
end;
$$;

create function private.chat_post_views_reactions_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  pts uuid[];
  mbs uuid[];
begin
  select array_agg(o.target_id), array_agg(o.member_id) into pts, mbs
    from old_marks o
   where exists (select 1 from public.chat_posts p where p.id = o.target_id);
  perform private.chat_post_seen_settle(pts, mbs);
  return null;
end;
$$;

create function private.chat_post_views_reactions_moved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.chat_post_seen_settle(array[old.target_id, new.target_id],
                                        array[old.member_id, new.member_id]);
  return null;
end;
$$;

-- Named to fire before *_room_stats_* (20261212170000).
create trigger chat_post_views_post_views_added
  after insert on public.chat_post_views
  referencing new table as new_marks
  for each statement execute function private.chat_post_views_marks_added();
create trigger chat_post_views_post_views_removed
  after delete on public.chat_post_views
  referencing old table as old_marks
  for each statement execute function private.chat_post_views_marks_removed();
create trigger chat_post_views_post_views_moved
  after update of post_id, member_id on public.chat_post_views
  for each row
  when (old.post_id is distinct from new.post_id or old.member_id is distinct from new.member_id)
  execute function private.chat_post_views_marks_moved();

create trigger chat_post_likes_post_views_added
  after insert on public.chat_post_likes
  referencing new table as new_marks
  for each statement execute function private.chat_post_views_marks_added();
create trigger chat_post_likes_post_views_removed
  after delete on public.chat_post_likes
  referencing old table as old_marks
  for each statement execute function private.chat_post_views_marks_removed();
create trigger chat_post_likes_post_views_moved
  after update of post_id, member_id on public.chat_post_likes
  for each row
  when (old.post_id is distinct from new.post_id or old.member_id is distinct from new.member_id)
  execute function private.chat_post_views_marks_moved();

create trigger chat_post_reactions_post_views_added
  after insert on public.chat_post_reactions
  referencing new table as new_marks
  for each statement execute function private.chat_post_views_reactions_added();
create trigger chat_post_reactions_post_views_removed
  after delete on public.chat_post_reactions
  referencing old table as old_marks
  for each statement execute function private.chat_post_views_reactions_removed();
-- Not on emoji: changing a reaction changes nothing here.
create trigger chat_post_reactions_post_views_moved
  after update of target_id, member_id on public.chat_post_reactions
  for each row
  when (old.target_id is distinct from new.target_id or old.member_id is distinct from new.member_id)
  execute function private.chat_post_views_reactions_moved();

-- Only the triggers and the functions above call these.
revoke all on function private.chat_post_views_lock(uuid[], boolean) from public, anon, authenticated;
revoke all on function private.chat_post_views_lock_posts(uuid[], boolean) from public, anon, authenticated;
revoke all on function private.chat_post_views_add(uuid[], bigint[]) from public, anon, authenticated;
revoke all on function private.chat_post_seen_by(uuid, uuid) from public, anon, authenticated;
revoke all on function private.chat_post_seen_add(uuid[], uuid[]) from public, anon, authenticated;
revoke all on function private.chat_post_seen_settle(uuid[], uuid[]) from public, anon, authenticated;
revoke all on function private.chat_post_views_post_added() from public, anon, authenticated;
revoke all on function private.chat_post_views_post_changed() from public, anon, authenticated;
revoke all on function private.chat_post_views_reads_added() from public, anon, authenticated;
revoke all on function private.chat_post_views_reads_removed() from public, anon, authenticated;
revoke all on function private.chat_post_views_reads_changed() from public, anon, authenticated;
revoke all on function private.chat_post_views_marks_added() from public, anon, authenticated;
revoke all on function private.chat_post_views_marks_removed() from public, anon, authenticated;
revoke all on function private.chat_post_views_marks_moved() from public, anon, authenticated;
revoke all on function private.chat_post_views_reactions_added() from public, anon, authenticated;
revoke all on function private.chat_post_views_reactions_removed() from public, anon, authenticated;
revoke all on function private.chat_post_views_reactions_moved() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. The counts as they stand, once
-- ----------------------------------------------------------------------------

insert into private.chat_post_seen (post_id, member_id)
select p.id, r.member_id
  from public.chat_posts p
  join public.chat_topic_reads r
    on r.topic_id = p.topic_id and r.last_read_at >= p.created_at
union
select s.post_id, s.member_id from public.chat_post_views s
union
select l.post_id, l.member_id from public.chat_post_likes l
union
select x.target_id, x.member_id from public.chat_post_reactions x;

insert into private.chat_post_view_shards (post_id, shard, view_count)
select s.post_id, 0, count(*)
  from private.chat_post_seen s
  join public.chat_posts p on p.id = s.post_id
 where s.member_id is distinct from p.author_id
 group by s.post_id;

-- ----------------------------------------------------------------------------
-- 7. The function adds up what was kept
-- ----------------------------------------------------------------------------

create or replace function public.chat_post_view_counts(post_ids uuid[])
returns table (post_id uuid, view_count bigint)
language sql stable security definer set search_path = '' as $$
  select p.id,
    coalesce((select sum(s.view_count)
                from private.chat_post_view_shards s
               where s.post_id = p.id), 0)::bigint
  from public.chat_posts p
  join public.chat_topics t on t.id = p.topic_id
  where p.id = any(post_ids)
    and p.removed_at is null
    and public.chat_room_is_readable(t.room_id);
$$;
revoke all on function public.chat_post_view_counts(uuid[]) from public, anon;
grant execute on function public.chat_post_view_counts(uuid[]) to authenticated;

comment on function public.chat_post_view_counts(uuid[]) is
  'How many members other than its author saw each standing post the caller may read: a read of its topic at or after it was written, a view, a like or a reaction. Never names. Kept by triggers in private.chat_post_seen and private.chat_post_view_shards. See 20261019010000 and 20261212220000.';
