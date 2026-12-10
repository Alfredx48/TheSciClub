-- Undo 20261210030000_faster_home_and_chat_reads.sql:
-- Restores exact staging definitions for chat_authors (20261118226000),
-- chat_post_scores (20261118190000), chat_mark_posts_seen (20261207080000),
-- chat_my_threads (20261204160000), home_topics_ranked (20261120100000),
-- event_photo_is_mine_to_see (20261206210000), storage.objects policy
-- (20261106050000), and chat_listing_prices / chat_thread_mention_only
-- policies (20261112120000, 20261113150000).

-- 1. Restore chat_authors (20261118226000)
create or replace view public.chat_authors with (security_barrier = true) as
select
  m.id,
  m.display_name,
  m.photo_path,
  m.photo_alt,
  m.avatar_color,
  m.level_range,
  m.exact_level,
  m.is_admin,
  (m.show_in_browse and m.status = 'active' and not exists (
    select 1 from public.member_blocks b
     where (b.blocker_id = auth.uid() and b.blocked_id = m.id)
        or (b.blocker_id = m.id and b.blocked_id = auth.uid())
  )) as has_profile,
  m.username::text as username,
  m.injury_type,
  m.condition_name,
  public.injury_stage(m.injury_date) as injury_stage,
  public.injury_band(m.injury_date) as injury_band
from public.members m
where public.is_member();

-- 2. Restore chat_post_scores (20261118190000)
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
revoke all on function public.chat_post_scores(uuid[]) from public, anon;
grant execute on function public.chat_post_scores(uuid[]) to authenticated, service_role;

-- 3. Restore chat_mark_posts_seen(uuid[], text) (20261207080000)
create or replace function public.chat_mark_posts_seen(post_ids uuid[], device text)
returns setof uuid
language plpgsql volatile security definer set search_path = '' as $$
begin
  if device is null or device not in ('mobile', 'desktop') then
    raise exception 'A device is mobile or desktop.' using errcode = '22023';
  end if;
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
  return query select public.chat_mark_posts_seen(post_ids);
end;
$$;
revoke all on function public.chat_mark_posts_seen(uuid[], text) from public, anon;
grant execute on function public.chat_mark_posts_seen(uuid[], text) to authenticated;

-- 4. Restore chat_my_threads() (20261204160000, security invoker)
drop function if exists public.chat_my_threads();
create function public.chat_my_threads()
returns table (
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
set search_path = ''
as $$
  select
    t.id,
    t.kind,
    t.name,
    t.event_id,
    t.created_at,
    t.last_message_at,
    (select count(*) from public.chat_thread_members c where c.thread_id = t.id) as member_count,
    (
      select o.member_id
      from public.chat_thread_members o
      where o.thread_id = t.id and o.member_id <> auth.uid() and t.kind = 'direct'
      limit 1
    ) as other_member_id,
    newest.body as last_body,
    newest.author_id as last_author_id,
    newest.created_at as last_at,
    newest.removed_at is not null as last_removed,
    exists (
      select 1
      from public.chat_messages n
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

-- 5. Restore home_topics_ranked(integer) (20261120100000)
create or replace function public.home_topics_ranked(max_rows integer default 40)
returns table(topic_id uuid, rank double precision, previews jsonb)
language sql
stable security definer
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
    select r.*
    from replies r
    where r.score >= 0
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

-- 6. Restore storage.objects policy (20261106050000), event_photo_is_mine_to_see
--    (20261206210000), and drop photo indexes
alter policy "a signed-in account reads the photographs it may see" on storage.objects
  using (
    bucket_id = 'photos'::text
    and (
      ((select public.is_member()) and public.event_photo_is_mine_to_see(name))
      or (storage.foldername(name))[1] = 'organizations'::text
      or (storage.foldername(name))[1] = ((select auth.uid()))::text
      or public.photo_is_my_claimable(name)
    )
  );

create or replace function public.event_photo_is_mine_to_see(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select object_name not like 'events/%'
    or exists (
      select 1 from public.events e
       where e.id::text = split_part(object_name, '/', 2)
         and (e.photo_path = object_name
              or e.more_photos @> jsonb_build_array(jsonb_build_object('path', object_name)))
         and public.can_see_event(e.id)
    )
    or exists (
      select 1 from public.events e
       where (e.photo_path = object_name
              or e.more_photos @> jsonb_build_array(jsonb_build_object('path', object_name)))
         and public.can_see_event(e.id)
    )
    or not exists (
      select 1 from public.events e
       where e.photo_path = object_name
          or e.more_photos @> jsonb_build_array(jsonb_build_object('path', object_name))
    );
$$;
revoke all on function public.event_photo_is_mine_to_see(text) from public, anon;
grant execute on function public.event_photo_is_mine_to_see(text) to authenticated;

drop index if exists public.events_more_photos_idx;
drop index if exists public.events_photo_path_idx;

-- 7. Restore chat_listing_prices (20261112120000) and chat_thread_mention_only (20261113150000) policies
drop policy if exists "the seller sets their own listing's price" on public.chat_listing_prices;
create policy "the seller sets their own listing's price"
  on public.chat_listing_prices
  for insert to authenticated
  with check (
    public.is_active_member()
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = auth.uid()
         and t.room_id = 'for-sale'
    )
  );

drop policy if exists "the seller changes their own listing's price" on public.chat_listing_prices;
create policy "the seller changes their own listing's price"
  on public.chat_listing_prices
  for update to authenticated
  using (
    public.is_active_member()
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = auth.uid()
         and t.room_id = 'for-sale'
    )
  )
  with check (
    public.is_active_member()
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = auth.uid()
         and t.room_id = 'for-sale'
    )
  );

drop policy if exists "the seller takes their own listing's price off" on public.chat_listing_prices;
create policy "the seller takes their own listing's price off"
  on public.chat_listing_prices
  for delete to authenticated
  using (
    public.is_active_member()
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = auth.uid()
    )
  );

drop policy if exists "members read their own mention-only" on public.chat_thread_mention_only;
create policy "members read their own mention-only" on public.chat_thread_mention_only
  for select using (member_id = auth.uid());

drop policy if exists "members set their own mention-only" on public.chat_thread_mention_only;
create policy "members set their own mention-only" on public.chat_thread_mention_only
  for insert with check (member_id = auth.uid() and public.is_thread_member(thread_id));

drop policy if exists "members clear their own mention-only" on public.chat_thread_mention_only;
create policy "members clear their own mention-only" on public.chat_thread_mention_only
  for delete using (member_id = auth.uid());

notify pgrst, 'reload schema';
