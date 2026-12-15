-- Undo 20261215100000_notification_texts.sql: notification_emails_send as
-- 20261202160000 made it, and the text functions gone. Deploy the earlier
-- push-notify first, so nothing calls them. sms_consents rows marked
-- 'stop_reply' stay stopped.

create or replace function public.notification_emails_send()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from private.notification_emails_due() d
      join public.notifications n on n.id = any(d.ids)
     where n.created_at > now() - interval '3 days'
  ) then
    perform public.push_notify_send('notification_email', jsonb_build_object('at', now()));
  end if;
end;
$$;

revoke all on function public.notification_emails_send() from public, anon, authenticated;

drop function if exists public.sms_stopped(text, text);
drop function if exists public.notification_texts(text, jsonb);
drop function if exists private.notification_texts_due(timestamptz);
