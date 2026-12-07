-- ============================================================================
-- Marking Home posts seen says which views were new
-- ============================================================================
-- Home bumps a post's view count locally after chat_mark_posts_seen lands
-- instead of refetching chat_post_view_counts for every card on screen
-- (src/lib/chat/home-views.ts). Because a member may already have viewed a
-- post in an earlier session, by reading its topic, or by liking or reacting
-- to it, only the database knows which marks actually raised view_count by
-- one.
--
-- Both overloads of chat_mark_posts_seen (20261019010000, 20261022030000) now
-- return setof uuid: only the post ids newly inserted into chat_post_views
-- where the member was not already counted by a topic read covering the post,
-- a like, or a reaction. Old app versions call them and ignore the return
-- value, so this stays compatible with already-running clients.
-- ============================================================================

drop function public.chat_mark_posts_seen(uuid[]);

-- At most 200 at once: Home sends what came on screen in the last moment.
create function public.chat_mark_posts_seen(post_ids uuid[])
returns setof uuid
language sql volatile security definer set search_path = '' as $$
  with inserted as (
    insert into public.chat_post_views (post_id, member_id)
    select p.id, auth.uid()
    from public.chat_posts p
    join public.chat_topics t on t.id = p.topic_id
    where p.id = any(post_ids[1:200])
      and p.removed_at is null
      and p.author_id is distinct from auth.uid()
      and public.is_active_member()
      and public.chat_room_is_readable(t.room_id)
    on conflict do nothing
    returning post_id
  )
  select i.post_id
  from inserted i
  join public.chat_posts p on p.id = i.post_id
  where not exists (
      select 1 from public.chat_topic_reads r
      where r.topic_id = p.topic_id
        and r.member_id = auth.uid()
        and r.last_read_at >= p.created_at
    )
    and not exists (
      select 1 from public.chat_post_likes l
      where l.post_id = p.id
        and l.member_id = auth.uid()
    )
    and not exists (
      select 1 from public.chat_post_reactions x
      where x.target_id = p.id
        and x.member_id = auth.uid()
    );
$$;
revoke all on function public.chat_mark_posts_seen(uuid[]) from public, anon;
grant execute on function public.chat_mark_posts_seen(uuid[]) to authenticated;

drop function public.chat_mark_posts_seen(uuid[], text);

-- A Home view, with the device it was seen on.
create function public.chat_mark_posts_seen(post_ids uuid[], device text)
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
