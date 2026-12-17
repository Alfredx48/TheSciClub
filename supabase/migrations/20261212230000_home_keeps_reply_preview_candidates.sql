-- ============================================================================
-- Home keeps each topic's reply preview candidates, and builds its cards with
-- fewer lookups
-- ============================================================================
-- private.home_reply_previews: per topic, the newest 8 replies that could be
-- previewed and the 4 best scored (score >= 1), in the order the ranking picks
-- them, each with its shown author_id (null when anonymous; the writer is
-- never stored) and anonymous flag. *_all says the list holds every such
-- reply. Same for every member; kept by triggers in the writing transaction.
--
-- home_topics_ranked: drops the reader's hidden members from the stored lists.
-- When they leave too few (no top left of a partial list, or fewer than two
-- recent left of a partial list) or a topic has no row, that topic is worked
-- out live exactly as 20261212180000 did. Same picks, kinds and order.
--
-- home_feed: replies fetched by id, not by scanning the topic; every author
-- read once from chat_authors for the whole page. Still invoker, so the row
-- policies still filter every post and author. Same JSON.
--
-- Locks: refreshes take the advisory lock refresh_home_rank takes for the
-- topic (one lock, one order: topic row, then this lock), then read in a new
-- statement, so each sees every earlier writer of the topic.
--
-- Undo:  supabase/undo/20261212230000.sql
-- ============================================================================

create table private.home_reply_previews (
  topic_id uuid primary key references public.chat_topics(id) on delete cascade,
  recent_ids uuid[] not null,
  recent_authors uuid[] not null,
  recent_anon boolean[] not null,
  recent_all boolean not null,
  top_ids uuid[] not null,
  top_authors uuid[] not null,
  top_anon boolean[] not null,
  top_all boolean not null,
  newest_at timestamptz
);
alter table private.home_reply_previews enable row level security;
revoke all on private.home_reply_previews from public, anon, authenticated;

-- The rows these topics should have, counted from scratch.
create function private.home_reply_previews_of(targets uuid[])
returns setof private.home_reply_previews
language sql stable security definer set search_path = '' as $$
  with eligible as materialized (
    select p.topic_id, p.id, p.author_id, p.anonymous, p.created_at,
           coalesce(e.likes - e.downvotes, 0) as score
      from private.chat_topic_openings o
      join public.chat_posts p on p.topic_id = o.topic_id
      left join private.chat_post_engagement e on e.post_id = p.id
     where o.topic_id = any(targets)
       and p.removed_at is null
       and (p.reply_to is null or p.reply_to = o.first_post_id)
       and p.id <> o.first_post_id
       and coalesce(e.likes - e.downvotes, 0) >= 0
  ),
  numbered as (
    select x.*,
      row_number() over (partition by x.topic_id
                         order by x.created_at desc, x.id desc) as rn,
      case when x.score >= 1 then row_number() over (
        partition by x.topic_id, x.score >= 1
        order by x.score desc, x.created_at desc, x.id desc) end as tn
    from eligible x
  ),
  lists as (
    select n.topic_id,
      array_agg(n.id order by n.rn) filter (where n.rn <= 8) as recent_ids,
      array_agg(n.author_id order by n.rn) filter (where n.rn <= 8) as recent_authors,
      array_agg(n.anonymous order by n.rn) filter (where n.rn <= 8) as recent_anon,
      count(*) <= 8 as recent_all,
      array_agg(n.id order by n.tn) filter (where n.tn <= 4) as top_ids,
      array_agg(n.author_id order by n.tn) filter (where n.tn <= 4) as top_authors,
      array_agg(n.anonymous order by n.tn) filter (where n.tn <= 4) as top_anon,
      count(n.tn) <= 4 as top_all,
      max(n.created_at) filter (where n.rn = 1) as newest_at
    from numbered n
    group by n.topic_id
  )
  select t.id,
    coalesce(l.recent_ids, '{}'), coalesce(l.recent_authors, '{}'),
    coalesce(l.recent_anon, '{}'), coalesce(l.recent_all, true),
    coalesce(l.top_ids, '{}'), coalesce(l.top_authors, '{}'),
    coalesce(l.top_anon, '{}'), coalesce(l.top_all, true),
    l.newest_at
  from public.chat_topics t
  left join lists l on l.topic_id = t.id
  where t.id = any(targets);
$$;

create function private.home_reply_previews_refresh(target uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if target is null then return; end if;
  perform pg_advisory_xact_lock(186120, hashtext(target::text));
  insert into private.home_reply_previews
  select * from private.home_reply_previews_of(array[target])
  on conflict (topic_id) do update set
    recent_ids = excluded.recent_ids, recent_authors = excluded.recent_authors,
    recent_anon = excluded.recent_anon, recent_all = excluded.recent_all,
    top_ids = excluded.top_ids, top_authors = excluded.top_authors,
    top_anon = excluded.top_anon, top_all = excluded.top_all,
    newest_at = excluded.newest_at;
  if not found then
    delete from private.home_reply_previews h where h.topic_id = target;
  end if;
end $$;

-- Posts. A new reply, the usual write, goes on the front of the recent list.
create function private.home_reply_previews_keep_posts()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare opening uuid;
begin
  if tg_op = 'INSERT' then
    select o.first_post_id into opening
      from private.chat_topic_openings o where o.topic_id = new.topic_id;
    -- The opening itself, or a reply to a reply: the lists do not change
    -- (a new opening refreshes through chat_topic_openings).
    if opening is null or new.id = opening or new.removed_at is not null
       or (new.reply_to is not null and new.reply_to <> opening) then
      return null;
    end if;
    perform pg_advisory_xact_lock(186120, hashtext(new.topic_id::text));
    update private.home_reply_previews h set
      recent_ids = (array[new.id] || h.recent_ids)[1:8],
      recent_authors = (array[new.author_id] || h.recent_authors)[1:8],
      recent_anon = (array[new.anonymous] || h.recent_anon)[1:8],
      recent_all = h.recent_all and cardinality(h.recent_ids) < 8,
      newest_at = new.created_at
     where h.topic_id = new.topic_id
       and (cardinality(h.recent_ids) = 0
            or (new.created_at, new.id) > (h.newest_at, h.recent_ids[1]));
    if not found then
      perform private.home_reply_previews_refresh(new.topic_id);
    end if;
    return null;
  end if;
  if tg_op = 'UPDATE' then
    perform private.home_reply_previews_refresh(new.topic_id);
  end if;
  if old.topic_id is distinct from (case when tg_op = 'UPDATE' then new.topic_id end) then
    perform private.home_reply_previews_refresh(old.topic_id);
  end if;
  return null;
end $$;

create function private.home_reply_previews_keep_opening()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.home_reply_previews_refresh(
    case when tg_op = 'DELETE' then old.topic_id else new.topic_id end);
  return null;
end $$;

-- Votes: only a changed score on a previewable reply matters.
create function private.home_reply_previews_keep_votes()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  before_score integer := case when tg_op = 'INSERT' then 0 else old.likes - old.downvotes end;
  after_score integer := case when tg_op = 'DELETE' then 0 else new.likes - new.downvotes end;
  topic uuid;
begin
  if before_score = after_score or (before_score < 0 and after_score < 0) then
    return null;
  end if;
  select p.topic_id into topic from public.chat_posts p
   where p.id = case when tg_op = 'DELETE' then old.post_id else new.post_id end;
  if topic is null then return null; end if; -- the post is going
  perform pg_advisory_xact_lock(186120, hashtext(topic::text));
  -- Checked after the lock, so a concurrent removal or move is seen.
  if exists (
    select 1 from public.chat_posts p
      join private.chat_topic_openings o on o.topic_id = p.topic_id
     where p.id = case when tg_op = 'DELETE' then old.post_id else new.post_id end
       and p.topic_id = topic and p.removed_at is null and p.id <> o.first_post_id
       and (p.reply_to is null or p.reply_to = o.first_post_id)
  ) then
    perform private.home_reply_previews_refresh(topic);
  end if;
  return null;
end $$;

-- Recount everything (after home_totals_rebuild, say) and list differences.
create function private.home_reply_previews_rebuild()
returns void
language plpgsql security definer set search_path = '' as $$
begin
  lock table public.chat_posts, private.chat_topic_openings,
    private.chat_post_engagement in share row exclusive mode;
  delete from private.home_reply_previews;
  insert into private.home_reply_previews
  select * from private.home_reply_previews_of(
    (select coalesce(array_agg(t.id), '{}') from public.chat_topics t));
end $$;

create function private.home_reply_previews_drift()
returns setof uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(s.topic_id, c.topic_id)
    from private.home_reply_previews s
    full join private.home_reply_previews_of(
      (select coalesce(array_agg(t.id), '{}') from public.chat_topics t)) c
      on c.topic_id = s.topic_id
   where s is distinct from c;
$$;

revoke all on function private.home_reply_previews_of(uuid[]),
  private.home_reply_previews_refresh(uuid), private.home_reply_previews_keep_posts(),
  private.home_reply_previews_keep_opening(), private.home_reply_previews_keep_votes(),
  private.home_reply_previews_rebuild(), private.home_reply_previews_drift()
  from public, anon, authenticated;

-- In a DO block because the Supabase CLI applies a file without BEGIN, where a
-- bare LOCK TABLE is refused; the lock still lasts until the file commits.
do $$ begin
  lock table public.chat_posts, private.chat_topic_openings, private.chat_post_engagement
    in share row exclusive mode;
end $$;

-- Names sort after chat_posts_home_opening_* and before keep_home_rank_*, so
-- the opening is current when these run and the lock order stays one way.
create trigger chat_posts_home_reply_previews_new
  after insert on public.chat_posts
  for each row execute function private.home_reply_previews_keep_posts();
create trigger chat_posts_home_reply_previews_moved
  after update on public.chat_posts
  for each row
  when (old.topic_id is distinct from new.topic_id
        or old.created_at is distinct from new.created_at
        or old.removed_at is distinct from new.removed_at
        or old.reply_to is distinct from new.reply_to
        or old.author_id is distinct from new.author_id
        or old.anonymous is distinct from new.anonymous)
  execute function private.home_reply_previews_keep_posts();
create trigger chat_posts_home_reply_previews_gone
  after delete on public.chat_posts
  for each row execute function private.home_reply_previews_keep_posts();
create trigger home_reply_previews_opening
  after insert or delete on private.chat_topic_openings
  for each row execute function private.home_reply_previews_keep_opening();
-- home_opening_refresh rewrites the row whenever a first post changes.
create trigger home_reply_previews_opening_moved
  after update on private.chat_topic_openings
  for each row when (old.first_post_id is distinct from new.first_post_id)
  execute function private.home_reply_previews_keep_opening();
create trigger home_reply_previews_votes
  after insert or update or delete on private.chat_post_engagement
  for each row execute function private.home_reply_previews_keep_votes();

insert into private.home_reply_previews
select * from private.home_reply_previews_of(
  (select coalesce(array_agg(t.id), '{}') from public.chat_topics t));

-- ------------------------------------------------------------ the ranking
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
  ranked as materialized (
    select c.id,c.last_post_at,private.home_rank_at(r,now()) as rank
      from candidates c
      join private.home_ranks r on r.topic_id=c.id
     order by rank desc,c.last_post_at desc,c.id desc
     limit least(greatest(coalesce(max_rows,40),1),100)
  ),
  -- The stored candidates the reader may see.
  stored as materialized (
    select r.id as topic_id, x.list, x.pos, x.post_id
      from ranked r
      join private.home_reply_previews h on h.topic_id = r.id
      cross join me
      cross join lateral (
        select 'r'::text as list, u.pos, u.post_id, u.author_id, u.anon
          from unnest(h.recent_ids, h.recent_authors, h.recent_anon)
               with ordinality as u(post_id, author_id, anon, pos)
        union all
        select 't', u.pos, u.post_id, u.author_id, u.anon
          from unnest(h.top_ids, h.top_authors, h.top_anon)
               with ordinality as u(post_id, author_id, anon, pos)
      ) x
     where not coalesce(x.author_id = any(me.hidden), false)
       and not (x.anon and x.post_id = any(me.hidden_anon_posts))
  ),
  -- Topics the stored lists settle for this reader: a top is left or there
  -- is none, and two recent are left or there are no more.
  settled as materialized (
    select r.id
      from ranked r
      join private.home_reply_previews h on h.topic_id = r.id
     where (h.top_all or exists (
              select 1 from stored s where s.topic_id = r.id and s.list = 't'))
       and (h.recent_all or (
              select count(*) from stored s where s.topic_id = r.id and s.list = 'r') >= 2)
  ),
  scored as materialized (
    select s.topic_id, s.post_id as id,
           case when s.list = 'r' then s.pos end as recent_pos,
           case when s.list = 't' then s.pos end as top_pos
      from stored s
     where s.topic_id in (select id from settled)
    union all
    -- The rest, live, as 20261212180000 did.
    select l.topic_id, l.id,
           row_number() over (partition by l.topic_id
                              order by l.created_at desc, l.id desc),
           case when l.score >= 1 then row_number() over (
             partition by l.topic_id, l.score >= 1
             order by l.score desc, l.created_at desc, l.id desc) end
      from (
        select r.id as topic_id, p.id, p.created_at,
               coalesce(e.likes - e.downvotes, 0)::integer as score
          from ranked r
          cross join me
          join private.chat_topic_openings opening on opening.topic_id = r.id
          join public.chat_posts p on p.topic_id = r.id
          left join private.chat_post_engagement e on e.post_id = p.id
         where r.id not in (select id from settled)
           and p.removed_at is null
           and (p.reply_to is null or p.reply_to = opening.first_post_id)
           and p.id <> opening.first_post_id
           and not coalesce(p.author_id = any(me.hidden), false)
           and not (p.anonymous and p.id = any(me.hidden_anon_posts))
           and coalesce(e.likes - e.downvotes, 0) >= 0
      ) l
  ),
  picks as (
    select r.id as topic_id, r.rank, r.last_post_at,
      (select s.id from scored s where s.topic_id = r.id and s.top_pos is not null
        order by s.top_pos limit 1) as top_id,
      (select s.id from scored s where s.topic_id = r.id and s.recent_pos is not null
        order by s.recent_pos limit 1) as newest_id
    from ranked r
  ),
  picks2 as (
    select p.*,
      (select s.id from scored s where s.topic_id = p.topic_id
          and s.recent_pos is not null and s.id is distinct from p.top_id
        order by s.recent_pos limit 1) as second_id
    from picks p
  ),
  picks3 as (
    select p.*,
      case
        when p.top_id is not null then null
        else (select s.id from scored s where s.topic_id = p.topic_id
                and s.recent_pos is not null and s.id is distinct from p.second_id
              order by s.recent_pos limit 1)
      end as third_id
    from picks2 p
  )
  select p.topic_id, p.rank,
    coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind) order by x.ord)
               filter (where x.id is not null), '[]'::jsonb)
  from picks3 p
  cross join lateral (values
    (1, p.top_id, 'top'),
    (2, p.second_id, case when p.second_id = p.newest_id then 'latest' else 'reply' end),
    (3, p.third_id, 'reply')
  ) as x(ord, id, kind)
  group by p.topic_id, p.rank, p.last_post_at
  order by p.rank desc, p.last_post_at desc, p.topic_id desc;
$$;

revoke all on function public.home_topics_ranked(integer) from public, anon;
grant execute on function public.home_topics_ranked(integer) to authenticated;

-- ------------------------------------------------------------ the cards
create or replace function public.home_feed(
  p_show text default 'all'::text,
  p_sort text default 'ranking'::text,
  max_rows integer default 40
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with picked as materialized (
    -- One of the two, by what was asked for: the other is never run.
    select r.topic_id, (r.ord - 1)::integer as ord, r.previews
    from public.home_topics_ranked(max_rows)
         with ordinality as r(topic_id, rank, previews, ord)
    where coalesce(p_show, 'all') = 'all' and coalesce(p_sort, 'ranking') = 'ranking'
    union all
    select s.topic_id, s.ord, null::jsonb
    from public.home_topics_shown(p_show, p_sort, max_rows) s
    where not (coalesce(p_show, 'all') = 'all' and coalesce(p_sort, 'ranking') = 'ranking')
  ),
  topics as materialized (
    select k.ord, k.previews, t.id, t.room_id, t.title, t.author_id, t.created_at,
      t.last_post_at, t.reply_count, t.is_question,
      jsonb_build_object(
        'id', room.id, 'name', room.name, 'description', room.description,
        'category', room.category, 'icon', room.icon, 'sort_order', room.sort_order,
        'opened_at', room.opened_at, 'show_in_home', room.show_in_home,
        'created_by', room.created_by) as room
    from picked k
    join public.chat_topics t on t.id = k.topic_id
    join public.chat_rooms room on room.id = t.room_id
      and room.show_in_home and room.opened_at is not null
  ),
  -- The first post the reader may see, as before.
  openings as materialized (
    select tp.id as topic_id, f.id, f.removed_at,
      jsonb_build_object(
        'id', f.id, 'topic_id', f.topic_id, 'author_id', f.author_id,
        'body', f.body, 'attachments', f.attachments,
        'created_at', f.created_at, 'removed_at', f.removed_at,
        'removed_by_admin', f.removed_by_admin, 'edited_at', f.edited_at,
        'reply_to', f.reply_to, 'link_preview', f.link_preview,
        'anonymous', f.anonymous, 'by_asker', f.by_asker,
        -- Whose name the card shows in place of a writer (20261201160000).
        'organization_author_id', f.organization_author_id) as body
    from topics tp
    cross join lateral (
      select f.* from public.chat_posts f
       where f.topic_id = tp.id
       order by f.created_at, f.id
       limit 1
    ) f
  ),
  -- The ranking's previews by id; other orders the first reply.
  replies as materialized (
    select tp.id as topic_id, p.id, p.author_id, p.created_at,
      jsonb_build_object(
        'id', p.id, 'topic_id', p.topic_id, 'author_id', p.author_id,
        'body', p.body, 'attachments', p.attachments,
        'created_at', p.created_at, 'removed_at', p.removed_at,
        'removed_by_admin', p.removed_by_admin, 'edited_at', p.edited_at,
        'reply_to', p.reply_to, 'link_preview', p.link_preview,
        'anonymous', p.anonymous, 'by_asker', p.by_asker) as body
    from topics tp
    left join openings o on o.topic_id = tp.id
    cross join lateral (
      select q.* from jsonb_array_elements(tp.previews) x
        join public.chat_posts q on q.id = (x ->> 'id')::uuid
       where q.topic_id = tp.id and q.removed_at is null
      union all
      (select f.* from public.chat_posts f
        where tp.previews is null
          and f.topic_id = tp.id and f.removed_at is null
          and f.id is distinct from o.id
          and (f.reply_to is null or f.reply_to = o.id)
        order by f.created_at, f.id
        limit 1)
    ) p
  ),
  authors as materialized (
    select coalesce(jsonb_object_agg(a.id::text, to_jsonb(a)), '{}'::jsonb) as by_id
      from public.chat_authors a
     where a.id = any (array(
       select tp.author_id from topics tp where tp.author_id is not null
       union
       select r.author_id from replies r where r.author_id is not null))
  ),
  reply_lists as (
    select r.topic_id,
      jsonb_agg(r.body || jsonb_build_object('author', au.by_id -> r.author_id::text)
                order by r.created_at, r.id) as list
    from replies r
    cross join authors au
    group by r.topic_id
  ),
  opening_ids as materialized (
    select coalesce(array_agg(o.id) filter (where o.removed_at is null), '{}'::uuid[]) as ids
    from openings o
  ),
  scores as (
    select s.post_id, s.score, s.my_vote, s.boost
    from opening_ids o
    cross join lateral public.chat_post_scores(o.ids) s
    where cardinality(o.ids) > 0
  ),
  views as (
    select v.post_id, v.view_count
    from opening_ids o
    cross join lateral public.chat_post_view_counts(o.ids) v
    where cardinality(o.ids) > 0
  ),
  engagement as (
    -- Shared totals less what the reader's hidden members did, as the row
    -- policies on chat_post_likes and chat_post_reactions show them.
    select g.post_id, g.like_count, g.my_like, g.reaction_counts, g.my_reactions
    from opening_ids o
    cross join lateral private.home_post_engagement(o.ids) g
    where cardinality(o.ids) > 0
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', tp.id,
        'room_id', tp.room_id,
        'room', tp.room,
        'title', tp.title,
        'author_id', tp.author_id,
        'created_at', tp.created_at,
        'last_post_at', tp.last_post_at,
        'reply_count', tp.reply_count,
        'is_question', tp.is_question,
        'ord', tp.ord,
        'previews', tp.previews,
        'author', au.by_id -> tp.author_id::text,
        'replies', coalesce(rl.list, '[]'::jsonb),
        'opening',
          case
            when o.id is null then '[]'::jsonb
            when o.removed_at is not null then jsonb_build_array(o.body)
            else jsonb_build_array(
              o.body || jsonb_build_object(
                'score', coalesce(sc.score, 0),
                'my_vote', coalesce(sc.my_vote, 0),
                'boost', sc.boost,
                'view_count', coalesce(vw.view_count, 0),
                'like_count', coalesce(eg.like_count, 0),
                'my_like', coalesce(eg.my_like, false),
                'reaction_counts', coalesce(eg.reaction_counts, '[]'::jsonb),
                'my_reactions', coalesce(eg.my_reactions, '[]'::jsonb)
              )
            )
          end
      )
      order by tp.ord
    ),
    '[]'::jsonb
  )
  from topics tp
  cross join authors au
  left join openings o on o.topic_id = tp.id
  left join reply_lists rl on rl.topic_id = tp.id
  left join scores sc on sc.post_id = o.id
  left join views vw on vw.post_id = o.id
  left join engagement eg on eg.post_id = o.id;
$$;

revoke all on function public.home_feed(text, text, integer) from public, anon;
grant execute on function public.home_feed(text, text, integer) to authenticated;

notify pgrst, 'reload schema';
