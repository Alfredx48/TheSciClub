-- ============================================================================
-- Who wrote an organization's post, and how to join an event open to asks,
-- stay with the people they are for
-- ============================================================================
-- Two leaks, found by the load test's access checks (2026-11-30) and fixed at
-- the owner's word, 2026-12-01.
--
-- 1. Posting as an organization (20261129195000) kept the writer in
--    author_id, on the topic and on its opening post: Home, Home's search and
--    any member reading chat_topics or chat_posts through the data API got the
--    writer's name, photo and member id, though the form says members see the
--    organization, not your name. Realtime sent the same rows.
--
--    An organization's topic is now kept as an anonymous one is
--    (20261120100000): no author_id on the topic or its opening post, the
--    writer in private.chat_anonymous_topics and chat_anonymous_posts, which
--    no member reads. Everything that finds a writer through
--    chat_post_writer and chat_topic_starter (editing and deleting your own,
--    the speed limit, notifications to the writer, blocks both ways, flags
--    and strikes) keeps working, as it does for anonymous posts. Who may know
--    the writer: the writer alone, as for an anonymous post
--    (20261120110000: administrators never see who); an administrator sees
--    the organization, can remove the post and can flag it, and a flag
--    reaches the writer. The opening post carries organization_author_id, as
--    before, and Home's feed now sends it, so Home shows the organization.
--    A mention in it is named for the organization in the bell and the push.
--    The posts already made are moved over below.
--
--    Older apps read author_id; with nothing in it they draw the post as
--    anonymous (as they do any anonymous post), never the writer.
--
-- 2. "Others can ask to join" (20261128200000) let every member read the
--    row of an invite-only or group event open to asks, so the meeting link,
--    the event's own link, the sign-up link, the invitation's files and the
--    import's bookkeeping could all be read by a member not yet let in,
--    though the page hid them.
--
--    events is read again only by its guests, as before 20261128200000
--    (can_see_event: invited, in the group, its hosts and organization,
--    administrators, or an answer already given). A member who may only ask
--    reads it from events_to_ask: the same columns, one row per such event,
--    with url, registration_url, meeting_url, feed_values and admin_override
--    empty, no attachments, and the access notes only for an in-person event
--    (an online one's may hold the dial-in). The tags, days, co-hosts and
--    series of those events are read through it too. public_event, which a
--    group event's link opens even signed out, leaves out the same links
--    for an event open to asks unless the reader is a guest. The description
--    is the organizer's own words and still shows: a link typed there is
--    seen.
--
--    Older apps read events by name; they keep working, a guest's included,
--    and simply do not list an event a member may only ask to join, as
--    before asking came. No column privilege changes, so no query fails.
--
-- Undo: supabase/undo/20261201160000.sql.
-- Probes: supabase/tests/organization-posts-hide-the-writer.sql and
-- supabase/tests/others-can-ask-to-join.sql.
-- ============================================================================

-- ====================================================== 1. organization posts

-- Kept anonymous from the first insert, so no row and no Realtime message
-- ever carries the writer.
create or replace function public.chat_create_topic_as_organization(
  room text, title text, body text, organization uuid,
  attachments text[] default '{}', question boolean default false
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  new_topic uuid;
begin
  if organization is null then
    raise exception 'Choose an organization.' using errcode = '22004';
  end if;
  if auth.uid() is null or not public.speaks_for(organization) then
    raise exception 'You cannot post as this organization.' using errcode = '42501';
  end if;

  -- Read by chat_anonymous_topic_check, for this insert only.
  perform set_config('club.organization_post', organization::text, true);
  insert into public.chat_topics (room_id, title, author_id, is_question, anonymous)
  values (room, btrim(title), null, coalesce(question, false), true)
  returning id into new_topic;
  perform set_config('club.organization_post', '', true);

  insert into public.chat_posts (topic_id, author_id, body, attachments, anonymous, organization_author_id)
  values (new_topic, null, btrim(body), coalesce(attachments, '{}'), true, organization);

  return new_topic;
end;
$$;

revoke all on function public.chat_create_topic_as_organization(text, text, text, uuid, text[], boolean) from public, anon;
grant execute on function public.chat_create_topic_as_organization(text, text, text, uuid, text[], boolean) to authenticated;

-- Only the opening post of a topic the caller just started anonymously, by
-- somebody who speaks for the organization, and never with a name on it.
create or replace function private.check_organization_post_author()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.organization_author_id is null then
    return new;
  end if;

  if auth.uid() is null
     or new.author_id is not null
     or not new.anonymous
     or not public.speaks_for(new.organization_author_id)
     or new.reply_to is not null then
    raise exception 'You cannot post as this organization.' using errcode = '42501';
  end if;

  -- Serialize with other posts, which update the topic's activity row.
  perform 1 from public.chat_topics t
   where t.id = new.topic_id and t.author_id is null and t.anonymous
     for no key update;
  if not found
     or not exists (select 1 from private.chat_anonymous_topics a
                     where a.topic_id = new.topic_id and a.member_id = auth.uid())
     or exists (select 1 from public.chat_posts where topic_id = new.topic_id) then
    raise exception 'Only a new topic can be posted as an organization.' using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function private.check_organization_post_author() from public, anon, authenticated;

-- 20261120110000's, with an organization's topic and post let through.
CREATE OR REPLACE FUNCTION private.chat_anonymous_topic_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  standing text;
  back_on timestamptz;
begin
  if not new.anonymous then
    return new;
  end if;
  if auth.uid() is null then
    raise exception 'Only a member can post anonymously.' using errcode = '42501';
  end if;
  -- An organization's topic, from chat_create_topic_as_organization
  -- (20261201160000): kept as an anonymous one so no member reads who wrote
  -- it, but it is the organization's, so neither the Marketplace's rule nor a
  -- pause of the writer's anonymous posting applies.
  if nullif(current_setting('club.organization_post', true), '') is not null
     and public.speaks_for(current_setting('club.organization_post', true)::uuid) then
    return new;
  end if;
  if exists (select 1 from public.chat_rooms r where r.id = new.room_id and r.category = 'Classifieds') then
    raise exception 'A post in the Marketplace carries your name, so people can reach you.'
      using errcode = '22023';
  end if;
  -- Flagged (20261120110000): anonymous posting is paused for a while, or
  -- gone for good once the membership has been paused for strikes.
  select s.state, s.paused_until into standing, back_on from private.anonymous_standing(auth.uid()) s;
  if standing = 'paused' then
    raise exception 'You can post anonymously again on %.',
      trim(to_char(back_on at time zone 'America/Los_Angeles', 'FMMonth FMDD, YYYY'))
      using errcode = '42501';
  elsif standing = 'ended' then
    raise exception 'You can no longer post anonymously: your membership was paused for strikes.'
      using errcode = '42501';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION private.chat_anonymous_post_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  standing text;
  back_on timestamptz;
begin
  if not new.anonymous then
    new.by_asker := false;
    return new;
  end if;
  if auth.uid() is null then
    raise exception 'Only a member can post anonymously.' using errcode = '42501';
  end if;
  -- An organization's post (20261201160000): check_organization_post_author
  -- decides it; as for its topic, the anonymous rules are not its.
  if new.organization_author_id is not null then
    new.by_asker := false;
    return new;
  end if;
  if exists (
    select 1 from public.chat_topics t
      join public.chat_rooms r on r.id = t.room_id
     where t.id = new.topic_id and r.category = 'Classifieds'
  ) then
    raise exception 'A post in the Marketplace carries your name, so people can reach you.'
      using errcode = '22023';
  end if;
  -- Flagged (20261120110000): anonymous posting is paused for a while, or
  -- gone for good once the membership has been paused for strikes.
  select s.state, s.paused_until into standing, back_on from private.anonymous_standing(auth.uid()) s;
  if standing = 'paused' then
    raise exception 'You can post anonymously again on %.',
      trim(to_char(back_on at time zone 'America/Los_Angeles', 'FMMonth FMDD, YYYY'))
      using errcode = '42501';
  elsif standing = 'ended' then
    raise exception 'You can no longer post anonymously: your membership was paused for strikes.'
      using errcode = '42501';
  end if;
  -- The asker following up under their own anonymous question: not its
  -- opening post, which is the question.
  new.by_asker := exists (
      select 1 from private.chat_anonymous_topics a
       where a.topic_id = new.topic_id and a.member_id = auth.uid()
    )
    and exists (select 1 from public.chat_posts p where p.topic_id = new.topic_id);
  return new;
end;
$function$;

revoke all on function private.chat_anonymous_topic_check() from public, anon, authenticated;
revoke all on function private.chat_anonymous_post_check() from public, anon, authenticated;

-- The organizations' posts already made: the writer moves to the private
-- tables, and the rows lose it. A mention's notice named the writer; it
-- names the organization now.
insert into private.chat_anonymous_topics (topic_id, member_id)
select t.id, t.author_id
  from public.chat_topics t
  join public.chat_posts p on p.topic_id = t.id and p.organization_author_id is not null
 where t.author_id is not null and t.author_id = p.author_id
on conflict do nothing;

insert into private.chat_anonymous_posts (post_id, member_id)
select p.id, p.author_id
  from public.chat_posts p
 where p.organization_author_id is not null and p.author_id is not null
on conflict do nothing;

update public.notifications n
   set actor_id = null
  from public.chat_posts p
 where p.id = n.post_id and p.organization_author_id is not null
   and n.kind = 'mention' and n.actor_id is not distinct from p.author_id;

update public.chat_topics t
   set author_id = null, anonymous = true
 where exists (select 1 from public.chat_posts p
                where p.topic_id = t.id and p.organization_author_id is not null);

update public.chat_posts p
   set author_id = null, anonymous = true
 where p.organization_author_id is not null;

-- Home's feed: the opening post says whose it is (20261124010000's otherwise).
CREATE OR REPLACE FUNCTION public.home_feed(p_show text DEFAULT 'all'::text, p_sort text DEFAULT 'ranking'::text, max_rows integer DEFAULT 40)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
          -- Whose name the card shows in place of a writer (20261201160000).
          'organization_author_id', f.organization_author_id) as body
      from public.chat_posts f
      where f.topic_id = t.id
      order by f.created_at, f.id
      limit 1
    ) opening on true
  ) card;
$function$;

-- The bell: a mention in an organization's post is named for it.
CREATE OR REPLACE FUNCTION public.my_notifications(before timestamp with time zone DEFAULT NULL::timestamp with time zone, max_rows integer DEFAULT 40)
 RETURNS TABLE(id uuid, kind text, count integer, created_at timestamp with time zone, seen boolean, read boolean, actor_id uuid, actor_name text, actor_photo text, place text, excerpt text, detail text, url text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select n.id, n.kind, n.count, n.created_at, n.seen_at is not null, n.read_at is not null,
         n.actor_id,
         -- An organization's post is named for it, never its writer (20261201160000).
         case when n.actor_id is null and p.organization_author_id is not null and n.kind = 'mention'
              then (select po.name from public.organizations po where po.id = p.organization_author_id)
              when n.actor_id is null and p.anonymous and n.kind in ('reply', 'reply_participant', 'mention')
              then private.chat_byline(true, p.by_asker, null)
              when n.actor_id is null and n.kind in ('direct', 'group', 'reply', 'reply_participant', 'like', 'group_add', 'reaction', 'mention', 'introduction', 'join_request', 'organization_request', 'family_link', 'checked_in', 'important', 'event_join_request')
              then 'Deleted member' else a.display_name end,
         a.photo_path,
         case
           when n.kind in ('direct', 'group', 'group_add', 'important')
                or (n.kind = 'reaction' and n.thread_id is not null) then
             coalesce(t.name, (select e.title from public.events e where e.id = t.event_id))
           when n.kind in ('reply', 'reply_participant', 'like', 'reaction', 'mention', 'anonymous_flagged') then tp.title
           when n.kind in ('event_reminder', 'event_starting', 'check_in_reminder', 'event_followup', 'event_notice', 'checked_in', 'event_join_request') then ev.title
           -- A cancelled event is gone; its title is kept in detail (20261120140000).
           when n.kind = 'event_changed' then coalesce(ev.title, private.event_change_title(n.detail))
           when n.kind in ('org_events', 'grant_open', 'invite_request', 'join_request', 'staff_verified') then o.name
           when n.kind = 'invite_joined' then j.display_name
           when n.kind = 'calendar_invite' then ci.payload ->> 'title'
           when n.kind = 'organization_request' then orq.draft ->> 'name'
           -- Who they are being introduced to; to the partner, the group.
           when n.kind = 'introduction' and n.detail = 'opened' and t.id is not null then t.name
           when n.kind = 'introduction' then ox.display_name
           -- What the actor is to the reader (20261107100000).
           -- To an administrator, who answered: the member, or on a flag the writer.
           when n.kind = 'strike_message' and public.is_admin()
                and private.strike_owner(split_part(n.detail, ':', 1), split_part(n.detail, ':', 2)::uuid)
                    is distinct from n.member_id then
             coalesce((select sm.display_name from public.member_strikes s
                         join public.members sm on sm.id = s.member_id
                        where split_part(n.detail, ':', 1) = 'strike'
                          and s.id = split_part(n.detail, ':', 2)::uuid), 'The writer')
           when n.kind = 'family_link' then
             case when fl.asker_id = n.member_id then fl.relation else private.family_inverse(fl.relation) end
         end,
         case
           when (n.kind in ('direct', 'group', 'important') or (n.kind = 'reaction' and n.thread_id is not null))
                and m.removed_at is null then
             left(nullif(btrim(m.body), ''), 160)
           when n.kind in ('reply', 'reply_participant', 'like', 'reaction', 'mention')
                and p.removed_at is null then
             left(nullif(btrim(p.body), ''), 160)
           -- The writer's own words, kept when the post was hidden.
           when n.kind = 'anonymous_flagged' then left(nullif(btrim(rb.body), ''), 160)
           when n.kind = 'strike_message' then
             (select left(sm.body, 160) from private.strike_messages sm
               where coalesce(sm.strike_id, sm.flag_id) = split_part(n.detail, ':', 2)::uuid
                 and sm.author_id is distinct from n.member_id
               order by sm.created_at desc limit 1)
           when n.kind = 'strike_given' then
             (select left(s.reason, 160) from public.member_strikes s where s.id = split_part(n.detail, ':', 2)::uuid)
           when n.kind = 'strike_withdrawn' and split_part(n.detail, ':', 1) = 'strike' then
             (select left(s.withdrawn_reason, 160) from public.member_strikes s where s.id = split_part(n.detail, ':', 2)::uuid)
           when n.kind = 'strike_withdrawn' then
             (select left(fl2.withdrawn_reason, 160) from private.chat_anonymous_flags fl2 where fl2.id = split_part(n.detail, ':', 2)::uuid)
           when n.kind = 'grant_open' then gr.name
           when n.kind = 'event_notice' then o.name
           when n.kind = 'introduction' and n.detail = 'asked' then left(ix.note, 160)
         end,
         n.detail,
         case
           when n.kind in ('direct', 'group', 'important')
                or (n.kind = 'reaction' and n.thread_id is not null) then
             '/chat/t/' || n.thread_id::text || coalesce('?message=' || n.message_id::text, '')
           when n.kind = 'group_add' then '/chat/t/' || n.thread_id::text
           when n.kind in ('reply', 'reply_participant', 'like', 'reaction', 'mention') then
             '/chat/rooms/' || tp.room_id || '/topics/' || tp.id::text
               || coalesce('?post=' || n.post_id::text, '')
           when n.kind = 'anonymous_flagged' then coalesce(
             '/strikes/flag/' || (select fl2.id::text from private.chat_anonymous_flags fl2
                                   where fl2.post_id = n.post_id order by fl2.flagged_at desc limit 1),
             '/chat/rooms/' || tp.room_id || '/topics/' || tp.id::text)
           when n.kind in ('strike_message', 'strike_given', 'strike_withdrawn') then
             '/strikes/' || split_part(n.detail, ':', 1) || '/' || split_part(n.detail, ':', 2)
           when n.kind = 'report' then '/admin?tab=reports'
           when n.kind = 'blocks_weekly' then '/admin?tab=reports#blocks'
           -- From a QR code or link: the administrators' tally, or for an
           -- org admin, who joined (20261028970000).
           when n.kind = 'invite_joined' and n.detail like 'qr:%' and public.is_admin() then '/admin?tab=invites'
           when n.kind = 'invite_joined' and n.detail like 'qr:%' then '/peers/' || n.joined_id::text
           when n.kind = 'invite_joined' then '/invites'
           when n.kind in ('event_reminder', 'event_starting', 'event_notice', 'checked_in') then '/events/' || n.event_id::text
           when n.kind = 'event_changed' then coalesce('/events/' || n.event_id::text, '/events')
           when n.kind = 'check_in_reminder' then '/events/' || n.event_id::text || '/check-in'
           when n.kind = 'event_followup' then '/events/' || n.event_id::text || '/review'
           when n.kind in ('org_events', 'grant_open', 'join_request') then '/events/organizations/' || n.organization_id::text
           when n.kind = 'invite_request' then '/invites#requests'
           when n.kind = 'staff_verified' then '/me#profession'
           when n.kind = 'event_join_request' then '/events/' || n.event_id::text || '/guests'
           when n.kind = 'calendar_invite' and n.detail in ('held', 'choose') then '/events/invites'
           when n.kind = 'calendar_invite' and ci.event_id is not null then '/events/' || ci.event_id::text
           when n.kind = 'calendar_invite' then '/events'
           when n.kind = 'organization_request' and n.detail = 'asked' then '/admin?tab=organizations'
           when n.kind = 'organization_request' and orq.organization_id is not null
             then '/events/organizations/' || orq.organization_id::text
           when n.kind = 'organization_request' then '/events?segment=orgs'
           when n.kind = 'profile_reminder' and n.detail = 'details' then '/profile/details'
           when n.kind = 'profile_reminder' then '/profile?resume'
           -- A partner who is not in it goes to their page.
           when n.kind = 'introduction' and n.detail = 'opened'
                and not exists (select 1 from public.chat_thread_members x
                                 where x.thread_id = n.thread_id and x.member_id = n.member_id)
             then '/partner'
           when n.kind = 'introduction' and n.detail = 'opened' then '/chat/t/' || n.thread_id::text
           when n.kind = 'introduction' then '/introductions/' || n.introduction_id::text
           when n.kind = 'family_link' then '/peers/' || n.actor_id::text
         end
    from public.notifications n
    left join public.members a on a.id = n.actor_id
    left join public.chat_threads t on t.id = n.thread_id
    left join public.chat_messages m on m.id = n.message_id
    left join public.chat_topics tp on tp.id = n.topic_id
    left join public.chat_posts p on p.id = n.post_id
    left join public.chat_removed_bodies rb on rb.post_id = n.post_id and n.kind = 'anonymous_flagged'
    left join public.events ev on ev.id = n.event_id
    left join public.organizations o on o.id = n.organization_id
    left join public.members j on j.id = n.joined_id
    left join public.organization_grants gr on gr.id = n.grant_id
    left join public.introductions ix on ix.id = n.introduction_id
    left join public.calendar_invites ci on ci.id = n.calendar_invite_id
    left join public.organization_requests orq on orq.id = n.organization_request_id
    left join public.family_links fl on fl.id = n.family_link_id
    left join public.members ox
      on ox.id = case when ix.first_id = n.member_id then ix.second_id else ix.first_id end
   where n.member_id = auth.uid()
     and public.is_member()
     and (before is null or n.created_at < before)
     and n.created_at > now() - interval '30 days'
     and case
       when n.kind in ('direct', 'group', 'group_add', 'important') then exists (
         select 1 from public.chat_thread_members x
          where x.thread_id = n.thread_id and x.member_id = auth.uid()
       )
       when n.kind in ('reply', 'reply_participant') then public.chat_room_is_readable(tp.room_id)
       -- A like is about the post, so it goes with the post.
       when n.kind = 'like' then p.removed_at is null and public.chat_room_is_readable(tp.room_id)
       when n.kind = 'reaction' and n.thread_id is not null then m.removed_at is null and exists (
         select 1 from public.chat_thread_members x
          where x.thread_id = n.thread_id and x.member_id = auth.uid()
       )
       when n.kind = 'reaction' then p.removed_at is null and public.chat_room_is_readable(tp.room_id)
       when n.kind = 'mention' then p.removed_at is null and public.chat_room_is_readable(tp.room_id)
       when n.kind in ('report', 'blocks_weekly') then public.is_admin()
       when n.kind = 'strike_message' then public.is_admin()
         or private.strike_owner(split_part(n.detail, ':', 1), split_part(n.detail, ':', 2)::uuid) = auth.uid()
       when n.kind = 'organization_request' and n.detail = 'asked' then public.is_admin()
       -- Only while they still speak for its organization.
       when n.kind = 'invite_request' then public.speaks_for(n.organization_id)
       when n.kind = 'join_request' then public.speaks_for(n.organization_id) or public.is_admin()
       -- Only while they may still change who is invited.
       when n.kind = 'event_join_request' then private.may_set_visibility(n.event_id)
       when n.kind = 'introduction' and n.detail = 'opened' then ix.introduced_by = auth.uid() or exists (
         select 1 from public.chat_thread_members x
          where x.thread_id = n.thread_id and x.member_id = auth.uid()
       )
       when n.kind = 'introduction' then ix.id is not null and ox.status = 'active'
       when n.kind = 'family_link' then fl.id is not null
       else true
     end
     and not exists (
       select 1 from public.member_blocks b
        where (b.blocker_id = auth.uid() and b.blocked_id in (n.actor_id, tp.author_id, ox.id))
           or (b.blocked_id = auth.uid() and b.blocker_id in (n.actor_id, tp.author_id, ox.id)
               and not public.is_admin())
     )
   order by n.created_at desc, n.id
   limit least(greatest(coalesce(max_rows, 40), 1), 100);
$function$;

-- The push for that mention, the same.
CREATE OR REPLACE FUNCTION private.push_owed_every(p_secret text, p_event text, p_key jsonb)
 RETURNS TABLE(endpoint text, p256dh text, auth text, kind text, actor_name text, body text, photo_count integer, subject text, detail text, url text, tag text, badge integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  key_id uuid;
begin
  if p_secret is null or p_secret is distinct from (
    select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'
  ) then
    raise exception 'Not the notification trigger.' using errcode = '42501';
  end if;

  if p_event in ('message', 'post', 'report', 'member_joined', 'grant_open', 'invite_request') then
    key_id := (p_key ->> 'id')::uuid;
  end if;

  if p_event = 'message' then
    -- Opens on the message itself (?message=), which the conversation
    -- scrolls to: a later look at the notification should not land on
    -- whatever was said since. Only those notifications_record marked for
    -- this message (20261105160000); detail is how many are unread, if more
    -- than one.
    return query
      select s.endpoint, s.p256dh, s.auth,
             t.kind, a.display_name, m.body, cardinality(m.attachments),
             -- A group's name, or its event's title (as the bell's place).
             case when t.kind = 'group' then
               coalesce(t.name, (select e.title from public.events e where e.id = t.event_id))
             end,
             case when n.count > 1 then n.count::text end,
             '/chat/t/' || t.id::text || '?message=' || m.id::text, 'thread:' || t.id::text,
             public.notification_badge(r.id)
        from public.chat_messages m
        join public.chat_threads t on t.id = m.thread_id
        join public.chat_thread_members tm
          on tm.thread_id = t.id and tm.member_id is distinct from m.author_id
        join public.members r on r.id = tm.member_id and r.status = 'active'
        join public.notifications n
          on n.member_id = r.id and n.tag = 'thread:' || t.id::text
         and n.read_at is null and n.pushed_message = m.id
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = m.author_id
       where m.id = key_id
         and m.removed_at is null
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id = m.author_id)
               or (b.blocker_id = m.author_id and b.blocked_id = r.id and not r.is_admin)
         )
         and not exists (
           select 1 from public.chat_thread_mutes x where x.thread_id = t.id and x.member_id = r.id
         );

  elsif p_event = 'post' then
    -- The starter ('reply'), and everybody else who has posted in the topic
    -- ('reply_participant'). Since 20261003000000 with the reply's words and
    -- its photograph count, as a message has; still no room and no topic.
    return query
      with p as (
        select p.id, coalesce(p.author_id, private.chat_post_writer(p.id)) as author_id, p.anonymous, p.by_asker, p.body, p.attachments,
               tp.id as topic_id, coalesce(tp.author_id, private.chat_topic_starter(tp.id)) as starter_id,
               tp.room_id, rm.opened_at
          from public.chat_posts p
          join public.chat_topics tp on tp.id = p.topic_id
          join public.chat_rooms rm on rm.id = tp.room_id
         where p.id = key_id and p.removed_at is null
      ),
      owed as (
        select p.starter_id as member_id, 'reply'::text as kind from p
         where p.starter_id is not null and p.starter_id is distinct from p.author_id
        union
        select distinct o.author_id, 'reply_participant'::text
          from p
          join (select coalesce(q.author_id, private.chat_post_writer(q.id)) as author_id, q.topic_id, q.removed_at
                  from public.chat_posts q) o on o.topic_id = p.topic_id and o.removed_at is null
         where o.author_id is not null
           and o.author_id is distinct from p.author_id
           and o.author_id is distinct from p.starter_id
      )
      select s.endpoint, s.p256dh, s.auth,
             owed.kind, private.chat_byline(p.anonymous, p.by_asker, a.display_name), p.body, coalesce(cardinality(p.attachments), 0),
             null::text, null::text,
             '/chat/rooms/' || p.room_id || '/topics/' || p.topic_id::text || '?post=' || p.id::text,
             'topic:' || p.topic_id::text,
             public.notification_badge(r.id)
        from p
        join owed on true
        join public.members r on r.id = owed.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = p.author_id
       where (p.opened_at is not null or r.is_admin)
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id in (p.author_id, p.starter_id))
               or (b.blocker_id in (p.author_id, p.starter_id) and b.blocked_id = r.id and not r.is_admin)
         )
         and not exists (
           select 1 from public.chat_topic_mutes x where x.topic_id = p.topic_id and x.member_id = r.id
         )
         and not exists (
           select 1 from public.chat_room_mutes x where x.room_id = p.room_id and x.member_id = r.id
         )
         -- Named in it: the mention says so instead, unless its push is off.
         and not exists (
           select 1 from public.chat_post_mentions x
            where x.post_id = p.id and x.member_id = r.id
              and not exists (
                select 1 from public.push_muted_kinds q where q.member_id = r.id and q.kind = 'mention'
              )
         )
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = owed.kind
         );

  elsif p_event = 'like' then
    -- The author of the liked post, once, with the start of their own post.
    -- Not the liker (the policy refuses liking your own, and this says so
    -- too), not somebody paused, not a post taken back or a like already
    -- undone by the time this runs, not a closed room to a member who can no
    -- longer read it, and not through a topic's or room's mute or the switch
    -- on Me. `detail` says whether it was the topic's opening post.
    return query
      with l as (
        select lk.member_id as liker_id, p.id as post_id, coalesce(p.author_id, private.chat_post_writer(p.id)) as author_id, p.body,
               p.attachments, tp.id as topic_id, tp.room_id, rm.opened_at,
               p.id = (select f.id from public.chat_posts f
                        where f.topic_id = tp.id
                        order by f.created_at, f.id limit 1) as is_opening
          from public.chat_post_likes lk
          join public.chat_posts p on p.id = lk.post_id and p.removed_at is null
          join public.chat_topics tp on tp.id = p.topic_id
          join public.chat_rooms rm on rm.id = tp.room_id
         where lk.post_id = (p_key ->> 'post_id')::uuid
           and lk.member_id = (p_key ->> 'member_id')::uuid
      )
      select s.endpoint, s.p256dh, s.auth,
             'like'::text, a.display_name, l.body, coalesce(cardinality(l.attachments), 0),
             null::text, case when l.is_opening then 'topic' else 'post' end,
             '/chat/rooms/' || l.room_id || '/topics/' || l.topic_id::text || '?post=' || l.post_id::text,
             'like:' || l.post_id::text,
             public.notification_badge(r.id)
        from l
        join public.members r on r.id = l.author_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = l.liker_id
       where l.author_id is distinct from l.liker_id
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id or (b.blocked_id = r.id and not r.is_admin))
              and (case when b.blocker_id = r.id then b.blocked_id else b.blocker_id end) in (
                l.liker_id,
                private.chat_topic_starter(l.topic_id)
              )
         )
         and (l.opened_at is not null or r.is_admin)
         and not exists (
           select 1 from public.chat_topic_mutes x where x.topic_id = l.topic_id and x.member_id = r.id
         )
         and not exists (
           select 1 from public.chat_room_mutes x where x.room_id = l.room_id and x.member_id = r.id
         )
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'like'
         )
         -- Only the first like or reaction on it pushes: decided when it
         -- happened, in public.push_owed (20261114100000).
         ;

  elsif p_event = 'reaction' and p_key ->> 'target' = 'message' then
    -- The message's author, with their own words; the emoji is as it is now,
    -- so one cleared before this runs sends nothing.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'reaction'::text, a.display_name, m.body, coalesce(cardinality(m.attachments), 0),
             null::text, 'message:' || x.emoji,
             '/chat/t/' || t.id::text || '?message=' || m.id::text,
             'reaction:' || m.id::text,
             public.notification_badge(r.id)
        from public.chat_message_reactions x
        join public.chat_messages m
          on m.id = x.target_id and m.removed_at is null and m.notice is null
        join public.chat_threads t on t.id = m.thread_id
        join public.chat_thread_members tm on tm.thread_id = t.id and tm.member_id = m.author_id
        join public.members r on r.id = m.author_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = x.member_id
       where x.target_id = (p_key ->> 'id')::uuid
         and x.member_id = (p_key ->> 'member_id')::uuid
         and x.emoji is not null
         and m.author_id is distinct from x.member_id
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id = x.member_id)
               or (b.blocker_id = x.member_id and b.blocked_id = r.id)
         )
         and not exists (
           select 1 from public.chat_thread_mutes q where q.thread_id = t.id and q.member_id = r.id
         )
         and not exists (
           select 1 from public.push_muted_kinds q where q.member_id = r.id and q.kind = 'reaction'
         )
         -- Only the first like or reaction on it pushes: decided when it
         -- happened, in public.push_owed (20261114100000).
         ;

  elsif p_event = 'reaction' and p_key ->> 'target' = 'post' then
    -- The post's author, as a like: 'topic:' for the topic's opening post.
    return query
      with l as (
        select x.member_id as reactor_id, x.emoji, p.id as post_id, coalesce(p.author_id, private.chat_post_writer(p.id)) as author_id, p.body,
               p.attachments, tp.id as topic_id, coalesce(tp.author_id, private.chat_topic_starter(tp.id)) as starter_id, tp.room_id, rm.opened_at,
               p.id = (select f.id from public.chat_posts f
                        where f.topic_id = tp.id
                        order by f.created_at, f.id limit 1) as is_opening
          from public.chat_post_reactions x
          join public.chat_posts p on p.id = x.target_id and p.removed_at is null
          join public.chat_topics tp on tp.id = p.topic_id
          join public.chat_rooms rm on rm.id = tp.room_id
         where x.target_id = (p_key ->> 'id')::uuid
           and x.member_id = (p_key ->> 'member_id')::uuid
           and x.emoji is not null
      )
      select s.endpoint, s.p256dh, s.auth,
             'reaction'::text, a.display_name, l.body, coalesce(cardinality(l.attachments), 0),
             null::text, case when l.is_opening then 'topic:' else 'post:' end || l.emoji,
             '/chat/rooms/' || l.room_id || '/topics/' || l.topic_id::text || '?post=' || l.post_id::text,
             'reaction:' || l.post_id::text,
             public.notification_badge(r.id)
        from l
        join public.members r on r.id = l.author_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = l.reactor_id
       where l.author_id is distinct from l.reactor_id
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id in (l.reactor_id, l.starter_id))
               or (b.blocker_id = l.reactor_id and b.blocked_id = r.id)
               or (b.blocker_id = l.starter_id and b.blocked_id = r.id and not r.is_admin)
         )
         and (l.opened_at is not null or r.is_admin)
         and not exists (
           select 1 from public.chat_topic_mutes q where q.topic_id = l.topic_id and q.member_id = r.id
         )
         and not exists (
           select 1 from public.chat_room_mutes q where q.room_id = l.room_id and q.member_id = r.id
         )
         and not exists (
           select 1 from public.push_muted_kinds q where q.member_id = r.id and q.kind = 'reaction'
         )
         -- Only the first like or reaction on it pushes: decided when it
         -- happened, in public.push_owed (20261114100000).
         ;

  elsif p_event = 'mention' then
    -- Each member the post named for the first time, checked again: 'topic'
    -- for a topic's opening post, as a like.
    return query
      with l as (
        select p.id as post_id, coalesce(p.author_id, private.chat_post_writer(p.id)) as author_id, p.anonymous, p.by_asker, p.body, p.attachments,
               tp.id as topic_id, coalesce(tp.author_id, private.chat_topic_starter(tp.id)) as starter_id, tp.room_id, rm.opened_at,
               p.organization_author_id,
               p.id = (select f.id from public.chat_posts f
                        where f.topic_id = tp.id
                        order by f.created_at, f.id limit 1) as is_opening
          from public.chat_posts p
          join public.chat_topics tp on tp.id = p.topic_id
          join public.chat_rooms rm on rm.id = tp.room_id
         where p.id = (p_key ->> 'id')::uuid and p.removed_at is null
      )
      select s.endpoint, s.p256dh, s.auth,
             'mention'::text,
             -- An organization's post is named for it (20261201160000).
             coalesce((select o.name from public.organizations o where o.id = l.organization_author_id),
                      private.chat_byline(l.anonymous, l.by_asker, a.display_name)), l.body, coalesce(cardinality(l.attachments), 0),
             null::text, case when l.is_opening then 'topic' else 'post' end,
             '/chat/rooms/' || l.room_id || '/topics/' || l.topic_id::text || '?post=' || l.post_id::text,
             'mention:' || l.post_id::text,
             public.notification_badge(r.id)
        from l
        join public.chat_post_mentions x
          on x.post_id = l.post_id and x.created_at = (p_key ->> 'at')::timestamptz
        join public.members r on r.id = x.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = l.author_id
       where r.id is distinct from l.author_id
         and (l.opened_at is not null or r.is_admin)
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id in (l.author_id, l.starter_id))
               or (b.blocker_id = l.author_id and b.blocked_id = r.id)
               or (b.blocker_id = l.starter_id and b.blocked_id = r.id and not r.is_admin)
         )
         and not exists (
           select 1 from public.chat_topic_mutes q where q.topic_id = l.topic_id and q.member_id = r.id
         )
         and not exists (
           select 1 from public.chat_room_mutes q where q.room_id = l.room_id and q.member_id = r.id
         )
         and not exists (
           select 1 from public.push_muted_kinds q where q.member_id = r.id and q.kind = 'mention'
         );

  elsif p_event = 'group_add' then
    return query
      select s.endpoint, s.p256dh, s.auth,
             'group_add'::text, a.display_name, null::text, 0,
             null::text, null::text,
             '/chat/t/' || t.id::text, 'thread:' || t.id::text,
             public.notification_badge(r.id)
        from public.chat_threads t
        join public.chat_thread_members tm
          on tm.thread_id = t.id and tm.member_id = (p_key ->> 'member_id')::uuid
        join public.members r on r.id = tm.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = (p_key ->> 'by')::uuid
       where t.id = (p_key ->> 'thread_id')::uuid
         and t.kind = 'group'
         and t.event_id is null
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id = (p_key ->> 'by')::uuid)
               or (b.blocker_id = (p_key ->> 'by')::uuid and b.blocked_id = r.id and not r.is_admin)
         )
         and (p_key ->> 'by') is not null
         and (p_key ->> 'by')::uuid <> tm.member_id
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'group_add'
         );

  elsif p_event = 'report' then
    -- Administrators, and not whoever made the report. Nothing about it
    -- reaches the lock screen but that it exists.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'report'::text, null::text, null::text, 0,
             null::text, null::text,
             '/admin?tab=reports', 'report:' || rep.id::text,
             public.notification_badge(r.id)
        from public.chat_reports rep
        join public.members r
          on r.is_admin and r.status = 'active' and r.id is distinct from rep.reporter_id
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where rep.id = key_id
         and rep.kind <> 'block'
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'report'
         );

  elsif p_event = 'member_joined' then
    return query
      select s.endpoint, s.p256dh, s.auth,
             'invite_joined'::text, joined.display_name, null::text, 0,
             null::text, null::text,
             -- From a QR code or link: who joined (20261028970000).
             case when i.qr_code_id is not null then '/peers/' || joined.id::text else '/invites' end,
             'joined:' || joined.id::text,
             public.notification_badge(r.id)
        from public.members joined
        join public.invites i on i.id = joined.invite_id
        join public.members r
          on r.id = i.invited_by_member_id and r.status = 'active' and r.id <> joined.id
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where joined.id = key_id
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'invite_joined'
         );

  -- 20261028980000: 24 hours before (quiet hours kept), and ten minutes before.
  elsif p_event = 'day_before' then
    return query
      select s.endpoint, s.p256dh, s.auth,
             'event_reminder'::text, null::text, null::text, 0,
             e.title,
             lower(to_char(e.start_time at time zone coalesce(e.timezone, f.timezone, 'America/Los_Angeles'), 'FMHH12:MIam')),
             '/events/' || e.id::text, 'event:' || e.id::text,
             public.notification_badge(r.id)
        from public.event_day_before_sent sent
        join public.events e on e.id = sent.event_id
        left join public.data_feeds f on f.id = e.feed_id
        join public.members r on r.id = sent.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where sent.batch = (p_key ->> 'batch')::timestamptz
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'event_reminder'
         );

  elsif p_event = 'starting' then
    return query
      select s.endpoint, s.p256dh, s.auth,
             'event_starting'::text, null::text, null::text, 0,
             e.title,
             lower(to_char(e.start_time at time zone coalesce(e.timezone, f.timezone, 'America/Los_Angeles'), 'FMHH12:MIam')),
             '/events/' || e.id::text, 'starting:' || e.id::text,
             public.notification_badge(r.id)
        from public.event_starting_sent sent
        join public.events e on e.id = sent.event_id
        left join public.data_feeds f on f.id = e.feed_id
        join public.members r on r.id = sent.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where sent.batch = (p_key ->> 'batch')::timestamptz
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'event_starting'
         );

  elsif p_event = 'invite_request' then
    -- Somebody asked an org admin for an invite (20261029030000).
    return query
      select s.endpoint, s.p256dh, s.auth,
             'invite_request'::text, null::text, null::text, 0,
             o.name,
             q.name,
             '/invites#requests', 'invite_request:' || o.id::text,
             public.notification_badge(r.id)
        from public.invite_requests q
        join public.organizations o on o.id = q.organization_id
        join public.members r on r.status = 'active' and (r.id = q.admin_id or r.id in (
          select d.member_id from private.invite_request_desk d
            join public.organization_representatives dr
              on dr.member_id = d.member_id and dr.organization_id = q.organization_id))
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where q.id = (p_key ->> 'id')::uuid
         and q.status = 'open'
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'invite_request'
         );

  elsif p_event = 'event_followup' then
    -- The morning after the event (20261031070000).
    return query
      select s.endpoint, s.p256dh, s.auth,
             'event_followup'::text, null::text, null::text, 0,
             e.title,
             null::text,
             '/events/' || e.id::text || '/review', 'followup:' || e.id::text,
             public.notification_badge(r.id)
        from public.event_followups_sent sent
        join public.events e on e.id = sent.event_id
        join public.members r on r.id = sent.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where sent.batch = (p_key ->> 'batch')::timestamptz
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'event_followup'
         );

  elsif p_event = 'check_in_reminder' then
    -- Thirty minutes after the event (20261031050000). Not once they have
    -- checked in after all.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'check_in_reminder'::text, null::text, null::text, 0,
             e.title,
             null::text,
             '/events/' || e.id::text || '/check-in', 'check_in:' || e.id::text,
             public.notification_badge(r.id)
        from public.event_check_in_reminders_sent sent
        join public.events e on e.id = sent.event_id
        join public.members r on r.id = sent.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where sent.batch = (p_key ->> 'batch')::timestamptz
         and not exists (
           select 1 from public.event_check_ins c
            where c.event_id = e.id and c.member_id = r.id
         )
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'check_in_reminder'
         );

  elsif p_event = 'calendar_invite' then
    -- What became of a calendar invitation (20261101000000): the row its
    -- trigger recorded, to whoever sent it. detail says which.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'calendar_invite'::text, null::text, null::text, 0,
             ci.payload ->> 'title',
             n.detail,
             case when n.detail in ('held', 'choose') then '/events/invites'
                  when ci.event_id is not null then '/events/' || ci.event_id::text
                  else '/events' end,
             n.tag,
             public.notification_badge(r.id)
        from public.notifications n
        join public.calendar_invites ci on ci.id = n.calendar_invite_id
        join public.members r on r.id = n.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where n.kind = 'calendar_invite'
         and n.calendar_invite_id = (p_key ->> 'id')::uuid
         and n.read_at is null
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'calendar_invite'
         );

  elsif p_event = 'organization_request' then
    -- A member asked to add an organization, or was answered (20261101010000):
    -- the rows the request's functions recorded. detail says which.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'organization_request'::text, a.display_name, null::text, 0,
             q.draft ->> 'name',
             n.detail,
             case when n.detail = 'asked' then '/admin?tab=organizations'
                  when q.organization_id is not null
                    then '/events/organizations/' || q.organization_id::text
                  else '/events?segment=orgs' end,
             n.tag,
             public.notification_badge(r.id)
        from public.notifications n
        join public.organization_requests q on q.id = n.organization_request_id
        join public.members r on r.id = n.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = n.actor_id
       where n.kind = 'organization_request'
         and n.organization_request_id = (p_key ->> 'id')::uuid
         and n.detail = p_key ->> 'step'
         and n.read_at is null
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'organization_request'
         );

  elsif p_event = 'join_request' then
    -- Somebody asked to join (20261031030000): the rows the trigger recorded.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'join_request'::text, a.display_name, null::text, 0,
             o.name,
             n.count::text,
             '/events/organizations/' || o.id::text, n.tag,
             public.notification_badge(r.id)
        from public.organization_join_requests q
        join public.organizations o on o.id = q.organization_id
        join public.members a on a.id = q.member_id
        join public.notifications n
          on n.kind = 'join_request'
         and n.organization_id = q.organization_id
         and n.actor_id = q.member_id
         and n.read_at is null
        join public.members r on r.id = n.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where q.organization_id = (p_key ->> 'organization_id')::uuid
         and q.member_id = (p_key ->> 'member_id')::uuid
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'join_request'
         );

  elsif p_event = 'introduction' then
    -- A partner introduced them, or both said yes (20261029100000): the rows
    -- make_introduction and answer_introduction recorded.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'introduction'::text, a.display_name, left(ix.note, 160), 0,
             case when n.detail = 'opened' then t.name else ox.display_name end,
             n.detail,
             case when n.detail = 'opened'
                       and not exists (select 1 from public.chat_thread_members x
                                        where x.thread_id = n.thread_id and x.member_id = r.id)
                    then '/partner'
                  when n.detail = 'opened' then '/chat/t/' || n.thread_id::text
                  else '/introductions/' || ix.id::text end,
             n.tag,
             public.notification_badge(r.id)
        from public.notifications n
        join public.introductions ix on ix.id = n.introduction_id
        join public.members r on r.id = n.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = n.actor_id
        left join public.members ox
          on ox.id = case when ix.first_id = r.id then ix.second_id else ix.first_id end
        left join public.chat_threads t on t.id = n.thread_id
       where n.kind = 'introduction'
         and n.introduction_id = (p_key ->> 'id')::uuid
         and n.detail = p_key ->> 'step'
         and n.read_at is null
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'introduction'
         )
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id in (n.actor_id, ox.id))
               or (b.blocker_id in (n.actor_id, ox.id) and b.blocked_id = r.id and not r.is_admin)
         );

  elsif p_event = 'family_link' then
    -- Asked to link as family, or the answer was yes (20261107100000).
    -- subject is what the actor is to the recipient.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'family_link'::text, a.display_name, null::text, 0,
             case when fl.asker_id = r.id then fl.relation else private.family_inverse(fl.relation) end,
             n.detail,
             '/peers/' || n.actor_id::text,
             n.tag,
             public.notification_badge(r.id)
        from public.notifications n
        join public.family_links fl on fl.id = n.family_link_id
        join public.members r on r.id = n.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = n.actor_id
       where n.kind = 'family_link'
         and n.family_link_id = (p_key ->> 'id')::uuid
         and n.detail = p_key ->> 'step'
         and n.read_at is null
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'family_link'
         )
         and not private.blocked_between(r.id, n.actor_id);

  elsif p_event = 'daily' then
    -- Tomorrow, in each event's own zone.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'event_reminder'::text, null::text, null::text, 0,
             e.title,
             lower(to_char(e.start_time at time zone coalesce(e.timezone, f.timezone, 'America/Los_Angeles'), 'FMHH12:MIam')),
             '/events/' || e.id::text, 'event:' || e.id::text,
             public.notification_badge(r.id)
        from public.events e
        left join public.data_feeds f on f.id = e.feed_id
        join public.event_rsvps rv on rv.event_id = e.id and rv.status = 'going'
        join public.members r on r.id = rv.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where e.all_day
         and (e.start_time at time zone coalesce(e.timezone, f.timezone, 'America/Los_Angeles'))::date
             = (now() at time zone coalesce(e.timezone, f.timezone, 'America/Los_Angeles'))::date + 1
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'event_reminder'
         );

    -- New in the last day from organizations a member follows, one per
    -- organization, counted.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'org_events'::text, null::text, null::text, 0,
             o.name,
             count(*)::text,
             '/events/organizations/' || o.id::text, 'org:' || o.id::text,
             public.notification_badge(s.member_id)
        from public.organization_follows fo
        join public.organizations o on o.id = fo.organization_id
        join public.events e
          on e.organization_id = o.id
         and e.created_at > now() - interval '24 hours'
         and e.start_time > now()
        join public.members r on r.id = fo.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'org_events'
         )
       group by s.endpoint, s.p256dh, s.auth, o.id, o.name;

  elsif p_event = 'grant_open' then
    -- A grant's applications opened: everybody following its organization.
    -- body is the grant's name, detail the day this cycle closes.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'grant_open'::text, null::text, g.name, 0,
             o.name,
             to_char(c.cycle_closes, 'FMMon FMDD'),
             '/events/organizations/' || o.id::text, 'grant:' || g.id::text,
             public.notification_badge(r.id)
        from public.organization_grant_windows gw
        join public.organization_grants g on g.id = gw.grant_id
        join public.organizations o on o.id = g.organization_id and o.removed_at is null
        cross join lateral public.grant_window_cycle(
          gw.opens_on, gw.closes_on, gw.yearly, (now() at time zone 'America/Los_Angeles')::date
        ) c
        join public.organization_follows fo on fo.organization_id = g.organization_id
        join public.members r on r.id = fo.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where gw.id = key_id
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'grant_open'
         );

  elsif p_event = 'profile_reminder' then
    -- Today's reminders to finish Your details or the profile. detail is the
    -- step; the address opens it.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'profile_reminder'::text, null::text, null::text, 0,
             null::text, pr.step,
             case pr.step when 'details' then '/profile/details' else '/profile?resume' end,
             'profile:' || pr.step,
             public.notification_badge(r.id)
        from public.profile_reminders pr
        join public.members r on r.id = pr.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where pr.sent_on = (p_key ->> 'day')::date
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'profile_reminder'
         );

  elsif p_event = 'blocks_weekly' then
    -- The week's count of blocks: the rows blocks_weekly_notify recorded, to
    -- administrators who have not switched off New reports. Names nobody.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'blocks_weekly'::text, null::text, null::text, 0,
             null::text, n.detail,
             '/admin?tab=reports#blocks', n.tag,
             public.notification_badge(r.id)
        from public.notifications n
        join public.members r on r.id = n.member_id and r.is_admin and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where n.kind = 'blocks_weekly'
         and n.tag = 'blocks:' || (p_key ->> 'day')
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'report'
         );
  elsif p_event = 'event_notice' then
    -- An org admin told them of an event (20261103000000): the rows that send wrote.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'event_notice'::text, o.name, null::text, 0,
             e.title,
             n.detail,
             '/events/' || e.id::text, n.tag,
             public.notification_badge(r.id)
        from public.notifications n
        join public.events e on e.id = n.event_id
        join public.organizations o on o.id = n.organization_id
        join public.members r on r.id = n.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where n.kind = 'event_notice'
         and n.event_id = (p_key ->> 'event_id')::uuid
         and n.created_at = (p_key ->> 'batch')::timestamptz
         and n.read_at is null
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'event_notice'
         );
  elsif p_event = 'checked_in' then
    -- An organizer ticked them as there (20261113120000): subject the event,
    -- detail the organization it made them a member of, if any.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'checked_in'::text, a.display_name, null::text, 0,
             e.title,
             n.detail,
             '/events/' || e.id::text, n.tag,
             public.notification_badge(r.id)
        from public.notifications n
        join public.events e on e.id = n.event_id
        join public.members r on r.id = n.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = n.actor_id
       where n.kind = 'checked_in'
         and n.event_id = (p_key ->> 'event_id')::uuid
         and n.member_id = (p_key ->> 'member_id')::uuid
         and n.read_at is null
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'checked_in'
         )
         and not private.blocked_between(r.id, n.actor_id);

  elsif p_event = 'important' and p_key ? 'waiting' then
    -- Whoever marked a message Important, told how many have not
    -- acknowledged after their three pushes (20261113140000).
    return query
      select s.endpoint, s.p256dh, s.auth,
             'important'::text, a.display_name, m.body, cardinality(m.attachments),
             coalesce(t.name, (select e.title from public.events e where e.id = t.event_id)),
             'waiting:' || n.count::text,
             '/chat/t/' || t.id::text || '?message=' || m.id::text,
             'important_waiting:' || m.id::text,
             public.notification_badge(r.id)
        from private.important_waiting_told w
        join public.chat_important_messages im on im.message_id = w.message_id
        join public.chat_messages m on m.id = im.message_id
        join public.chat_threads t on t.id = im.thread_id
        join public.members r on r.id = im.marked_by and r.status = 'active'
        join public.notifications n
          on n.member_id = r.id and n.tag = 'important_waiting:' || m.id::text and n.read_at is null
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = m.author_id
       where w.batch = (p_key ->> 'waiting')::timestamptz
         and im.unmarked_at is null
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'important'
         );

  elsif p_event = 'important' then
    -- A message marked Important (20261113140000), first or again: to each
    -- member in that run who has not acknowledged it. Through a muted group,
    -- not past a block. detail 'reminder' after the first.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'important'::text, a.display_name, m.body, cardinality(m.attachments),
             coalesce(t.name, (select e.title from public.events e where e.id = t.event_id)),
             case when (
               select count(*) from private.important_pushes q
                where q.message_id = p.message_id and q.member_id = p.member_id
             ) > 1 then 'reminder' end,
             '/chat/t/' || t.id::text || '?message=' || m.id::text,
             'important:' || m.id::text,
             public.notification_badge(r.id)
        from private.important_pushes p
        join public.chat_important_messages im on im.message_id = p.message_id and im.unmarked_at is null
        join public.chat_messages m on m.id = p.message_id and m.removed_at is null
        join public.chat_threads t on t.id = im.thread_id
        join public.chat_thread_members tm on tm.thread_id = t.id and tm.member_id = p.member_id
        join public.members r on r.id = p.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = m.author_id
       where p.batch = (p_key ->> 'batch')::timestamptz
         and not exists (
           select 1 from public.chat_important_acks k
            where k.message_id = p.message_id and k.member_id = p.member_id
         )
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'important'
         )
         and not private.blocked_between(r.id, m.author_id);
  end if;
end;
$function$;

-- ===================================================== 2. events open to asks

-- The row, and every column, to its guests only: 20261022180000's policy.
drop policy "members read the events they can see" on public.events;
create policy "members read the events they can see" on public.events
  for select to authenticated
  using ((select public.is_member()) and (audience in ('public', 'club') or public.can_see_event(id)));

-- A member who may ask: the event as a club event is seen, without the ways
-- in. The view runs as its owner, past events' policy, so its own where is
-- the whole rule; security_barrier keeps a caller's filters from running
-- before it.
create view public.events_to_ask with (security_barrier = true) as
select e.id, e.short_link, e.title, e.description, e.description_html, e.detail_summary,
       e.start_time, e.end_time, e.location, e.city,
       null::text as url,
       null::text as registration_url,
       e.event_format, e.organization_id, e.host_name, e.feed_id, e.series_id,
       e.photo_path, e.photo_alt, e.more_photos, e.timezone, e.all_day, e.state,
       e.audience,
       null::jsonb as admin_override,
       null::jsonb as feed_values,
       null::text as meeting_url,
       e.postal_code, e.cancelled_at, e.open_to_asks,
       case when e.event_format = 'in_person' then e.access_details end as access_details,
       e.location_precision, e.created_at, e.updated_at
  from public.events e
 where e.open_to_asks
   and e.audience in ('people', 'groups')
   and (select public.is_member())
   and public.can_browse_event(e.id)
   and not public.can_see_event(e.id);

comment on view public.events_to_ask is
  'Events open to asks, as a member who may ask to join sees them: no meeting, event or sign-up link. Guests read events. See 20261201160000.';

revoke all on public.events_to_ask from public, anon, authenticated;
grant select on public.events_to_ask to authenticated;

-- Their tags, days, co-hosts and series, as the events'.
drop policy "members read the tags of events they can see" on public.event_tags;
create policy "members read the tags of events they can see" on public.event_tags
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.id = event_tags.event_id)
    or exists (select 1 from public.events_to_ask a where a.id = event_tags.event_id)));

drop policy "members read the days of the events they can see" on public.event_days;
create policy "members read the days of the events they can see" on public.event_days
  for select to authenticated
  using (
    exists (select 1 from public.events e where e.id = event_days.event_id)
    or exists (select 1 from public.events_to_ask a where a.id = event_days.event_id));

drop policy "members read the co-hosts of events they can see" on public.event_cohosts;
create policy "members read the co-hosts of events they can see" on public.event_cohosts
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.id = event_cohosts.event_id)
    or exists (select 1 from public.events_to_ask a where a.id = event_cohosts.event_id)));

drop policy "members read the series of events they can see" on public.event_series;
create policy "members read the series of events they can see" on public.event_series
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.series_id = event_series.id)
    or exists (select 1 from public.events_to_ask a where a.series_id = event_series.id)));

-- A group event's page from its link: the same links left out.
CREATE OR REPLACE FUNCTION public.public_event(event uuid)
 RETURNS TABLE(id uuid, title text, description text, description_html text, start_time timestamp with time zone, end_time timestamp with time zone, all_day boolean, timezone text, location text, city text, state text, event_format text, url text, registration_url text, photo_path text, photo_alt text, more_photos jsonb, organization_id uuid, organization_name text, organization_short_code text, organization_logo_path text, takes_rsvps boolean, access_details text, cancelled_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select e.id, e.title, e.description, e.description_html, e.start_time, e.end_time,
         e.all_day, e.timezone, e.location, e.city, e.state, e.event_format,
         case when h.hidden then null else e.url end,
         case when h.hidden then null else e.registration_url end,
         e.photo_path, e.photo_alt, e.more_photos,
         o.id, o.name, o.short_code, o.logo_path,
         e.feed_id is null or coalesce(o.collects_rsvps, false),
         case when h.hidden and e.event_format is distinct from 'in_person' then null else e.access_details end,
         e.cancelled_at
    from public.events e
    left join public.organizations o on o.id = e.organization_id and o.removed_at is null
    -- Open to asks, how to join is for its guests only (20261201160000).
    cross join lateral (
      select e.open_to_asks and e.audience in ('people', 'groups') and not public.can_see_event(e.id) as hidden
    ) h
   where e.id = event
     and (not private.event_link_is_closed(e.audience) or public.can_see_event(e.id));
$function$;
