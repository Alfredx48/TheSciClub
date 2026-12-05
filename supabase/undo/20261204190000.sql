-- Undo 20261204190000_faster_badges_home_and_chat.sql

drop function if exists public.chat_post_home_meta(uuid[]);
drop function if exists private.my_badge_counts_pass(integer);

create or replace view public.chat_authors as
  select id,
         display_name,
         photo_path,
         photo_alt,
         avatar_color,
         level_range,
         exact_level,
         is_admin,
         show_in_browse and status = 'active'::text and not (exists (
           select 1 from public.member_blocks b
            where b.blocker_id = auth.uid() and b.blocked_id = m.id
               or b.blocker_id = m.id and b.blocked_id = auth.uid()
         )) as has_profile,
         username::text as username,
         injury_type,
         condition_name,
         public.injury_stage(injury_date) as injury_stage,
         public.injury_band(injury_date) as injury_band
    from public.members m
   where public.is_member();

create or replace function public.my_badge_counts()
returns table(chat_unread integer, unseen integer, unseen_outside_chat integer, icon_kinds integer)
language sql
stable
set search_path = ''
as $$
  select public.chat_unread_count(), u.unseen, u.unseen_outside_chat,
         public.my_unseen_notification_kinds()
    from private.my_unseen_counts() u;
$$;

revoke all on function public.my_badge_counts() from public, anon;
grant execute on function public.my_badge_counts() to authenticated;

create or replace function public.chat_post_scores(post_ids uuid[])
returns table(post_id uuid, score integer, my_vote smallint, boost integer)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.id,
    private.chat_post_score(p.id),
    case
      when exists (select 1 from public.chat_post_likes l where l.post_id = p.id and l.member_id = auth.uid()) then 1
      when exists (select 1 from public.chat_post_downvotes d where d.post_id = p.id and d.member_id = auth.uid()) then -1
      else 0
    end::smallint,
    case when public.is_admin() then private.chat_post_boost(p.id) end
  from public.chat_posts p
  join public.chat_topics t on t.id = p.topic_id
  where p.id = any (post_ids[1:1000])
    and public.chat_room_is_readable(t.room_id);
$$;

create or replace function public.chat_mark_posts_seen(post_ids uuid[], device text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if device is null or device not in ('mobile', 'desktop') then
    raise exception 'A device is mobile or desktop.' using errcode = '22023';
  end if;
  perform public.chat_mark_posts_seen(post_ids);
  insert into public.chat_post_view_devices (post_id, member_id, device)
  select p.id, auth.uid(), device
  from public.chat_posts p
  join public.chat_topics t on t.id = p.topic_id
  where p.id = any(post_ids[1:200])
    and p.removed_at is null
    and p.author_id is distinct from auth.uid()
    and public.is_active_member()
    and public.chat_room_is_readable(t.room_id)
  on conflict do nothing;
end;
$$;

drop function if exists public.chat_my_threads();
create function public.chat_my_threads()
returns table(
  id uuid, kind text, name text, event_id uuid, created_at timestamptz,
  last_message_at timestamptz, member_count bigint, other_member_id uuid,
  last_body text, last_author_id uuid, last_at timestamptz, last_removed boolean,
  unread boolean, photo_path text, last_notice text,
  last_reaction text, last_reaction_by uuid, last_reaction_to text
)
language sql
stable
set search_path = ''
as $$
  select
    t.id, t.kind, t.name, t.event_id, t.created_at, t.last_message_at,
    (select count(*) from public.chat_thread_members c where c.thread_id = t.id) as member_count,
    (
      select o.member_id from public.chat_thread_members o
       where o.thread_id = t.id and o.member_id <> auth.uid() and t.kind = 'direct'
       limit 1
    ) as other_member_id,
    newest.body as last_body,
    newest.author_id as last_author_id,
    newest.created_at as last_at,
    newest.removed_at is not null as last_removed,
    exists (
      select 1 from public.chat_messages n
       where n.thread_id = t.id
         and n.created_at > mine.last_read_at
         and n.author_id is distinct from auth.uid()
    ) as unread,
    t.photo_path,
    newest.notice as last_notice,
    reacted.emoji as last_reaction,
    reacted.member_id as last_reaction_by,
    reacted.body as last_reaction_to
  from public.chat_threads t
  join public.chat_thread_members mine
    on mine.thread_id = t.id and mine.member_id = auth.uid()
  left join lateral (
    select g.body, g.author_id, g.created_at, g.removed_at, g.notice
      from public.chat_messages g
     where g.thread_id = t.id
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
     order by x.reacted_at desc
     limit 1
  ) reacted on true
  where not (t.kind = 'direct' and exists (
    select 1 from public.chat_thread_members o
     where o.thread_id = t.id
       and o.member_id = any ((select public.my_blocked_member_ids())::uuid[])
  ))
  order by t.last_message_at desc;
$$;

revoke all on function public.chat_my_threads() from public, anon;
grant execute on function public.chat_my_threads() to authenticated;

create or replace function public.home_topics_ranked(max_rows integer default 40)
returns table(topic_id uuid, rank double precision, previews jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  with hidden as (select private.my_hidden_member_ids() as ids),
  candidates as materialized (
    select t.id, t.last_post_at
    from public.chat_topics t
    join public.chat_rooms room on room.id = t.room_id
    cross join hidden
    where room.show_in_home and room.opened_at is not null
      and public.chat_room_is_readable(t.room_id)
      and not coalesce(t.author_id = any (hidden.ids), false)
      and not (t.anonymous and t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]))
    order by t.last_post_at desc, t.id desc
    limit 300
  ),
  ranked as materialized (
    select c.id, c.last_post_at, private.chat_topic_rank(c.id, auth.uid()) as rank
    from candidates c
    order by rank desc, c.last_post_at desc, c.id desc
    limit least(greatest(coalesce(max_rows, 40), 1), 100)
  ),
  replies as materialized (
    select r.id as topic_id, p.id, p.created_at, p.author_id,
      private.chat_post_score(p.id) as score,
      false as unread
    from ranked r
    cross join hidden
    join public.chat_posts p on p.topic_id = r.id
    cross join lateral (
      select f.id from public.chat_posts f where f.topic_id = r.id
       order by f.created_at, f.id limit 1
    ) opening
    where p.removed_at is null
      and (p.reply_to is null or p.reply_to = opening.id)
      and p.id <> opening.id
      and not coalesce(p.author_id = any (hidden.ids), false)
      and not (p.anonymous and p.id = any ((select private.my_hidden_anonymous_post_ids())::uuid[]))
  ),
  scored as (
    select r.* from replies r where r.score >= 0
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
    select r.topic_id, (r.ord - 1)::integer as ord, r.previews
    from public.home_topics_ranked(max_rows)
         with ordinality as r(topic_id, rank, previews, ord)
    where coalesce(p_show, 'all') = 'all' and coalesce(p_sort, 'ranking') = 'ranking'
    union all
    select s.topic_id, s.ord, null::jsonb
    from public.home_topics_shown(p_show, p_sort, max_rows) s
    where not (coalesce(p_show, 'all') = 'all' and coalesce(p_sort, 'ranking') = 'ranking')
  )
  select coalesce(jsonb_agg(card.body order by card.ord), '[]'::jsonb)
  from (
    select k.ord,
      jsonb_build_object(
        'id', t.id,
        'room_id', t.room_id,
        'room', jsonb_build_object(
          'id', room.id, 'name', room.name, 'description', room.description,
          'category', room.category, 'icon', room.icon, 'sort_order', room.sort_order,
          'opened_at', room.opened_at, 'show_in_home', room.show_in_home,
          'created_by', room.created_by),
        'title', t.title,
        'author_id', t.author_id,
        'created_at', t.created_at,
        'last_post_at', t.last_post_at,
        'reply_count', t.reply_count,
        'is_question', t.is_question,
        'ord', k.ord,
        'previews', k.previews,
        'author', (select to_jsonb(a) from public.chat_authors a where a.id = t.author_id),
        'opening', case when opening.id is null then '[]'::jsonb
                        else jsonb_build_array(opening.body) end,
        'replies', coalesce((
          select jsonb_agg(
                   jsonb_build_object(
                     'id', p.id, 'topic_id', p.topic_id, 'author_id', p.author_id,
                     'body', p.body, 'attachments', p.attachments,
                     'created_at', p.created_at, 'removed_at', p.removed_at,
                     'removed_by_admin', p.removed_by_admin, 'edited_at', p.edited_at,
                     'reply_to', p.reply_to, 'link_preview', p.link_preview,
                     'anonymous', p.anonymous, 'by_asker', p.by_asker,
                     'author', (select to_jsonb(a) from public.chat_authors a
                                 where a.id = p.author_id))
                   order by p.created_at, p.id)
          from public.chat_posts p
          where p.topic_id = t.id
            and p.removed_at is null
            and case
              when k.previews is not null then
                p.id in (select (x ->> 'id')::uuid from jsonb_array_elements(k.previews) x)
              else
                p.id = (
                  select f.id from public.chat_posts f
                   where f.topic_id = t.id and f.removed_at is null
                     and f.id is distinct from opening.id
                     and (f.reply_to is null or f.reply_to = opening.id)
                   order by f.created_at, f.id limit 1)
            end
        ), '[]'::jsonb)
      ) as body
    from picked k
    join public.chat_topics t on t.id = k.topic_id
    join public.chat_rooms room on room.id = t.room_id
      and room.show_in_home and room.opened_at is not null
    left join lateral (
      select f.id,
        jsonb_build_object(
          'id', f.id, 'topic_id', f.topic_id, 'author_id', f.author_id,
          'body', f.body, 'attachments', f.attachments,
          'created_at', f.created_at, 'removed_at', f.removed_at,
          'removed_by_admin', f.removed_by_admin, 'edited_at', f.edited_at,
          'reply_to', f.reply_to, 'link_preview', f.link_preview,
          'anonymous', f.anonymous, 'by_asker', f.by_asker,
          'organization_author_id', f.organization_author_id) as body
      from public.chat_posts f
      where f.topic_id = t.id
      order by f.created_at, f.id
      limit 1
    ) opening on true
  ) card;
$$;

notify pgrst, 'reload schema';
