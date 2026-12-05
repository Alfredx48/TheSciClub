-- ============================================================================
-- App feedback, triaged on the admin site (the owner, 2026-12-03)
-- ============================================================================
-- Feedback on the app is a topic in the App Feedback room (feedback-card.tsx).
-- Admin › App feedback lists every one of them with a status and a priority,
-- shows the whole thread, and replies in it as the administrator, so nobody
-- has to go back into the app to answer.
--
-- Resolving one posts a reply that says when the fix is on the website and
-- when it is in the iPhone app. When either was still to come, a scheduled
-- job (scripts/feedback-fix-updates.mjs) posts again once it is out, and
-- notes it here (web_told_at, app_told_at), so it is said once.
--
-- The triage is the administrators' own: no policy lets anybody else read it,
-- and every function here refuses anybody but an administrator. A reply is an
-- ordinary post in the topic, notified as any reply is. No Privacy change:
-- administrators already read the room.
-- ============================================================================

create table if not exists public.app_feedback_triage (
  topic_id uuid primary key references public.chat_topics (id) on delete cascade,
  status text not null default 'new'
    check (status in ('new', 'planned', 'in_progress', 'resolved', 'closed')),
  priority text check (priority in ('urgent', 'high', 'normal', 'low')),
  -- The change that fixed it: its key in the change log (admin/changes.mjs), the same on
  -- tests, staging and main. Null when it was resolved without one.
  fix_key text check (fix_key ~ '^[0-9a-f]{12}$'),
  fix_title text check (char_length(fix_title) <= 300),
  resolved_at timestamptz,
  resolved_by uuid references public.members (id) on delete set null,
  -- When the thread was told the fix is on the website, and in the iPhone app.
  web_told_at timestamptz,
  app_told_at timestamptz,
  -- The iPhone app's version that has the fix, once it is known.
  app_version text check (app_version ~ '^\d+(\.\d+){1,2}$'),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.members (id) on delete set null
);

comment on table public.app_feedback_triage is
  'Admin › App feedback: a status and a priority for a topic in the App Feedback room, and what its thread was told about the fix.';

alter table public.app_feedback_triage enable row level security;
revoke all on public.app_feedback_triage from anon, authenticated;
-- The scheduled job reads what is still to be told and notes what it told.
grant select, update on public.app_feedback_triage to service_role;

-- For the scheduled job: what is still to be told.
create index if not exists app_feedback_triage_untold_idx
  on public.app_feedback_triage (resolved_at)
  where status = 'resolved' and fix_key is not null and (web_told_at is null or app_told_at is null);

-- ------------------------------------------------------------------- the room
-- The room was started in the app, so its id is not a fixed one: it is found by
-- its name, as the app finds it (appFeedbackRoom), closed ones included.
create or replace function private.app_feedback_room_ids()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select r.id from public.chat_rooms r where r.name ~* '^\s*app feedback\s*$';
$$;

revoke all on function private.app_feedback_room_ids() from public, anon, authenticated;

-- ------------------------------------------------------------------- the list
create or replace function public.admin_app_feedback()
returns table (
  topic_id uuid,
  room_id text,
  title text,
  created_at timestamptz,
  last_post_at timestamptz,
  reply_count int,
  author_id uuid,
  author_name text,
  body text,
  attachments text[],
  last_by_admin boolean,
  status text,
  priority text,
  fix_key text,
  fix_title text,
  resolved_at timestamptz,
  resolved_by_name text,
  web_told_at timestamptz,
  app_told_at timestamptz,
  app_version text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can read app feedback.' using errcode = '42501';
  end if;
  return query
    select t.id, t.room_id, t.title, t.created_at, t.last_post_at, t.reply_count,
           case when t.anonymous then null else t.author_id end,
           case when t.anonymous then null else m.display_name end,
           first_post.body, first_post.attachments,
           coalesce(last_post.by_admin, false),
           coalesce(f.status, 'new'), f.priority, f.fix_key, f.fix_title, f.resolved_at,
           resolver.display_name, f.web_told_at, f.app_told_at, f.app_version
      from public.chat_topics t
      left join public.members m on m.id = t.author_id
      left join public.app_feedback_triage f on f.topic_id = t.id
      left join public.members resolver on resolver.id = f.resolved_by
      left join lateral (
        select p.body, p.attachments from public.chat_posts p
         where p.topic_id = t.id order by p.created_at, p.id limit 1
      ) first_post on true
      left join lateral (
        -- The last word: an administrator's, or still the member's.
        select coalesce(a.is_admin, false) as by_admin from public.chat_posts p
          left join public.members a on a.id = p.author_id
         where p.topic_id = t.id and p.removed_at is null
         order by p.created_at desc, p.id desc limit 1
      ) last_post on true
     where t.room_id in (select private.app_feedback_room_ids())
     order by t.created_at desc;
end;
$$;

revoke all on function public.admin_app_feedback() from public, anon;
grant execute on function public.admin_app_feedback() to authenticated;

-- ----------------------------------------------------------------- the thread
create or replace function public.admin_app_feedback_posts(p_topic uuid)
returns table (
  post_id uuid,
  created_at timestamptz,
  author_id uuid,
  author_name text,
  by_admin boolean,
  body text,
  attachments text[],
  removed boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can read app feedback.' using errcode = '42501';
  end if;
  return query
    select p.id, p.created_at,
           case when p.anonymous then null else p.author_id end,
           case when p.anonymous then null else m.display_name end,
           coalesce(m.is_admin, false) and not p.anonymous,
           case when p.removed_at is null then p.body else '' end,
           case when p.removed_at is null then p.attachments else '{}'::text[] end,
           p.removed_at is not null
      from public.chat_posts p
      join public.chat_topics t on t.id = p.topic_id
      left join public.members m on m.id = p.author_id
     where p.topic_id = p_topic
       and t.room_id in (select private.app_feedback_room_ids())
     order by p.created_at, p.id;
end;
$$;

revoke all on function public.admin_app_feedback_posts(uuid) from public, anon;
grant execute on function public.admin_app_feedback_posts(uuid) to authenticated;

-- ------------------------------------------------------------------ the triage
create or replace function private.app_feedback_topic_check(p_topic uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can triage app feedback.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.chat_topics t
     where t.id = p_topic and t.room_id in (select private.app_feedback_room_ids())
  ) then
    raise exception 'That feedback is not there any more.' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function private.app_feedback_topic_check(uuid) from public, anon, authenticated;

-- A status and a priority. Leaving Resolved keeps what was told: resolving it
-- again tells only what is new.
create or replace function public.admin_triage_app_feedback(
  p_topic uuid,
  p_status text,
  p_priority text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.app_feedback_topic_check(p_topic);
  if p_status = 'resolved' then
    raise exception 'Resolve it with its reply.' using errcode = '22023';
  end if;
  insert into public.app_feedback_triage as f (topic_id, status, priority, updated_by)
  values (p_topic, p_status, p_priority, auth.uid())
  on conflict (topic_id) do update
    set status = excluded.status,
        priority = excluded.priority,
        resolved_at = null,
        updated_at = now(),
        updated_by = auth.uid();
end;
$$;

revoke all on function public.admin_triage_app_feedback(uuid, text, text) from public, anon;
grant execute on function public.admin_triage_app_feedback(uuid, text, text) to authenticated;

-- ------------------------------------------------------------------ a reply
-- An ordinary post in the topic, by the administrator, notified as any reply.
create or replace function public.admin_reply_app_feedback(p_topic uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  posted uuid;
begin
  perform private.app_feedback_topic_check(p_topic);
  if p_body is null or btrim(p_body) = '' then
    raise exception 'Write a reply first.' using errcode = '22023';
  end if;
  insert into public.chat_posts (topic_id, author_id, body)
  values (p_topic, auth.uid(), btrim(p_body))
  returning id into posted;
  return posted;
end;
$$;

revoke all on function public.admin_reply_app_feedback(uuid, text) from public, anon;
grant execute on function public.admin_reply_app_feedback(uuid, text) to authenticated;

-- ---------------------------------------------------------------- resolving
-- The reply and the status in one: the thread is never told it is fixed by a
-- status that did not stick, nor the other way round. What the reply already
-- said about the website and the iPhone app is noted, so the scheduled job
-- says only what was still to come.
create or replace function public.admin_resolve_app_feedback(
  p_topic uuid,
  p_body text,
  p_priority text,
  p_fix_key text,
  p_fix_title text,
  p_web_told boolean,
  p_app_told boolean,
  p_app_version text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  posted uuid;
begin
  perform private.app_feedback_topic_check(p_topic);
  if p_body is not null and btrim(p_body) <> '' then
    insert into public.chat_posts (topic_id, author_id, body)
    values (p_topic, auth.uid(), btrim(p_body))
    returning id into posted;
  end if;
  insert into public.app_feedback_triage as f (
    topic_id, status, priority, fix_key, fix_title, resolved_at, resolved_by,
    web_told_at, app_told_at, app_version, updated_by
  )
  values (
    p_topic, 'resolved', p_priority, p_fix_key, p_fix_title, now(), auth.uid(),
    case when p_web_told or p_fix_key is null then now() end,
    case when p_app_told or p_fix_key is null then now() end,
    p_app_version, auth.uid()
  )
  on conflict (topic_id) do update
    set status = 'resolved',
        priority = excluded.priority,
        fix_key = excluded.fix_key,
        fix_title = excluded.fix_title,
        resolved_at = now(),
        resolved_by = auth.uid(),
        web_told_at = excluded.web_told_at,
        app_told_at = excluded.app_told_at,
        app_version = excluded.app_version,
        updated_at = now(),
        updated_by = auth.uid();
  return posted;
end;
$$;

revoke all on function public.admin_resolve_app_feedback(uuid, text, text, text, text, boolean, boolean, text)
  from public, anon;
grant execute on function public.admin_resolve_app_feedback(uuid, text, text, text, text, boolean, boolean, text)
  to authenticated;
