-- Email dispatch consumes existing bells and never creates a bell of its own.
-- Avoid planning all bell writers. Undo with supabase/undo/20261220030000.sql.
CREATE OR REPLACE FUNCTION public.push_notify_send(p_event text, p_key jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  target text;
  secret text;
begin
  perform set_config('sciclub.message_push', '', true);
  begin
    if p_event is distinct from 'notification_email' then
      perform public.notifications_record(p_event, p_key);
    end if;
  exception when others then
    raise warning 'notifications_record: %', sqlerrm;
  end;
  -- Nobody owed a push for this message: no request, no push_owed.
  if p_event = 'message' and current_setting('sciclub.message_push', true) = 'no' then
    return;
  end if;

  select s.decrypted_secret into target
    from vault.decrypted_secrets s where s.name = 'push_notify_url';
  if target is null or target = '' then
    return;  -- switched off
  end if;
  select s.decrypted_secret into secret
    from vault.decrypted_secrets s where s.name = 'push_notify_secret';

  perform net.http_post(
    url := target,
    body := jsonb_build_object('event', p_event, 'key', p_key),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', secret),
    timeout_milliseconds := 10000
  );
exception when others then
  raise warning 'push_notify_send: %', sqlerrm;
end;
$function$;
