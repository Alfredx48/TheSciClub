-- Undo 20261229180000_new_app_feedback_tells_who_answers_it.sql: nobody is told of new app
-- feedback, and push_admin_alert_owed is as 20261227110000 left it.

drop trigger if exists chat_topics_app_feedback_filed on public.chat_topics;
drop function if exists private.app_feedback_filed();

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

drop table if exists private.app_feedback_watchers;
