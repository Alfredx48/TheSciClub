-- ============================================================================
-- New app feedback tells the administrators who answer it
-- ============================================================================
-- 2026-12-29. A new topic in the App Feedback room sends a push to the
-- administrators named in private.app_feedback_watchers, with its title and
-- a link to it on the admin site (/feedback/<first 8 of its id>, as an
-- assignment's message has, 20261205200000). Before, somebody had to open the
-- room or Admin › App feedback to find it.
--
-- - Nobody is named here, so nobody is told until somebody is, on the project
--   itself and never in this repository:
--     insert into private.app_feedback_watchers (member_id) values ('<member id>');
-- - Whoever wrote it is not told of their own.
-- - It says the title only, never who wrote it: feedback can be anonymous.
-- - Read when it is sent: a topic deleted by then, or somebody who is no
--   longer an active administrator, gets nothing.
-- - It goes by the 'admin_alert' push (20261122090000), so the push-notify
--   edge function does not change. The other alerts go to whom they did.
--
-- Probe: supabase/tests/app-feedback-watchers.sql
-- Undo: supabase/undo/20261229180000.sql
-- ============================================================================

create table private.app_feedback_watchers (
  member_id uuid primary key references public.members (id) on delete cascade
);

comment on table private.app_feedback_watchers is
  'The administrators told by a push when app feedback is filed. See 20261229180000.';

alter table private.app_feedback_watchers enable row level security;
revoke all on private.app_feedback_watchers from public, anon, authenticated;

create function private.app_feedback_filed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.room_id in (select private.app_feedback_room_ids())
     and exists (select from private.app_feedback_watchers) then
    perform public.push_notify_send('admin_alert',
      jsonb_build_object('kind', 'app_feedback', 'topic_id', new.id));
  end if;
  return null;
exception when others then
  -- The feedback is kept whatever becomes of the push.
  raise warning 'app_feedback_filed: %', sqlerrm;
  return null;
end;
$$;

revoke all on function private.app_feedback_filed() from public, anon, authenticated;

create trigger chat_topics_app_feedback_filed
  after insert on public.chat_topics
  for each row execute function private.app_feedback_filed();

-- As 20261227110000 left it, with new app feedback before the rest.
create or replace function public.push_admin_alert_owed(p_secret text, p_key jsonb)
returns table (endpoint text, p256dh text, auth text, kind text, actor_name text, body text,
               photo_count integer, subject text, detail text, url text, tag text, badge integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  only_member uuid;
begin
  if p_secret is null or p_secret is distinct from (
    select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'
  ) then
    raise exception 'Not the notification trigger.' using errcode = '42501';
  end if;
  if p_key ->> 'kind' = 'app_feedback' then
    return query
      select s.endpoint, s.p256dh, s.auth, 'admin_alert'::text, null::text,
             'New app feedback: ' || left(btrim(regexp_replace(t.title, '\s+', ' ', 'g')), 200),
             0, null::text, 'app_feedback'::text,
             'https://admin.thesciclub.com/feedback/' || left(t.id::text, 8),
             'admin-alert:app_feedback:' || t.id::text, null::integer
        from public.chat_topics t
        join private.app_feedback_watchers w
          on w.member_id is distinct from private.chat_topic_starter(t.id)
        join public.members m on m.id = w.member_id and m.is_admin and m.status = 'active'
        join public.push_subscriptions s on s.member_id = m.id
       where t.id = (p_key ->> 'topic_id')::uuid;
    return;
  end if;
  if p_key ->> 'kind' = 'journey_failed' then
    select w.journey_alert_member into only_member
      from private.watch_settings w
      join public.members m on m.id = w.journey_alert_member
     where m.is_admin and m.status = 'active'
       and exists (select from public.push_subscriptions s where s.member_id = m.id);
  end if;
  return query
    select s.endpoint, s.p256dh, s.auth, 'admin_alert'::text, null::text,
           left(p_key ->> 'text', 300), 0, null::text, p_key ->> 'kind',
           'https://admin.thesciclub.com/'::text, 'admin-alert:' || coalesce(p_key ->> 'kind', ''),
           null::integer
      from public.members m
      join public.push_subscriptions s on s.member_id = m.id
     where m.is_admin and m.status = 'active'
       and (only_member is null or m.id = only_member);
end;
$$;
