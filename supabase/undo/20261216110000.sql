-- Undo 20261216110000_notification_texts_short_links_where_the_app_knows_them.sql:
-- notification_texts as 20261215110000 made it, every link /notifications?t=.
-- Deploy the earlier push-notify first, or after: it reads the column by name.

drop function if exists public.notification_texts(text, jsonb);

-- As 20261215100000 made it, and each text's short link.
create function public.notification_texts(p_secret text, p_key jsonb)
returns table (phone text, name text, which text, items jsonb, link text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  due record;
  told jsonb;
  claims text := current_setting('request.jwt.claims', true);
  claim_sub text := current_setting('request.jwt.claim.sub', true);
  asked_at timestamptz := coalesce((p_key ->> 'at')::timestamptz, now());
begin
  if p_secret is null or p_secret is distinct from (
    select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'
  ) then
    raise exception 'Not the notification trigger.' using errcode = '42501';
  end if;

  -- The emails' lock: the two share what was told and sent.
  perform pg_advisory_xact_lock(hashtext('notification_emails'));

  delete from private.text_links l where l.created_at < asked_at - interval '30 days';

  for due in select * from private.notification_texts_due(asked_at) loop
    perform set_config('request.jwt.claims',
                       jsonb_build_object('sub', due.member_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', due.member_id::text, true);
    select jsonb_agg(jsonb_build_object(
             'kind', x.kind, 'count', x.count, 'actor', x.actor_name, 'place', x.place,
             'detail', x.detail, 'url', x.url, 'at', x.created_at) order by x.created_at desc)
      into told
      from public.my_notifications(null, 100) x
     where x.id = any(due.ids);
    perform set_config('request.jwt.claims', coalesce(claims, ''), true);
    perform set_config('request.jwt.claim.sub', coalesce(claim_sub, ''), true);

    insert into private.notification_emailed as e (notification_id, through)
    select n.id, n.created_at from public.notifications n where n.id = any(due.ids)
    on conflict (notification_id) do update set through = excluded.through;

    if told is not null then
      insert into private.notification_emails_sent (member_id, which, sent_at)
      values (due.member_id, due.which, asked_at);
      phone := (select c.phone from public.sms_consents c
                 where c.member_id = due.member_id and c.opted_out_at is null);
      name := (select m.display_name from public.members m where m.id = due.member_id);
      which := due.which;
      items := told;
      -- One thing: straight to it. More: the notifications.
      link := private.new_text_link(
        due.member_id,
        case when jsonb_array_length(told) = 1 and coalesce(told -> 0 ->> 'url', '') ~ '^/[^/\\]'
             then told -> 0 ->> 'url' else '/notifications' end);
      return next;
    end if;
  end loop;
end;
$$;

revoke all on function public.notification_texts(text, jsonb) from public, anon, authenticated;
grant execute on function public.notification_texts(text, jsonb) to service_role;

drop function if exists private.knows_short_text_links(uuid);
