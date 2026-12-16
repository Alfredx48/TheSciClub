-- ============================================================================
-- Notification texts link by /t/<code> where the member's app knows it
-- ============================================================================
-- Texts link by thesciclub.com/notifications?t=<code> (20261215110000)
-- because the App Store and Play Store apps carry their own copy of the
-- pages, and one built before /t/ shows "Page not found" for it. /t/<code> is
-- 14 characters shorter, so a text uses it where every way the member comes
-- knows it:
--
-- * the website and the Home Screen app: they load the current pages, which
--   have /t/ from the release that brings these texts;
-- * a store app whose pages were built after that release (app_built, the
--   minute its pages were built, from member_device_checks).
--
-- So: the club has seen the member (a device check), and the latest store app
-- on each kind of device they have used carries pages built from
-- 2026-12-17 12:00 UTC on. If the release with /t/ comes later than that,
-- move this minute to the release's, or a store app built before it would be
-- sent /t/ links. Anyone else keeps /notifications?t=, which every version
-- opens.
--
-- Expand only: notification_texts gains a column; push-notify reads it by
-- name and an earlier push-notify ignores it.
--
-- Undo: supabase/undo/20261216110000.sql
-- ============================================================================

create or replace function private.knows_short_text_links(p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.member_device_checks c where c.member_id = p_member)
     and not exists (
       select 1
         from (select distinct on (c.os) c.app_built
                 from public.member_device_checks c
                where c.member_id = p_member and c.surface = 'app'
                order by c.os, c.seen_at desc) latest
        -- The minute its pages were built, as 2026-12-17T12:00; none: before.
        where latest.app_built is null or latest.app_built < '2026-12-17T12:00'
     );
$$;

revoke all on function private.knows_short_text_links(uuid) from public, anon, authenticated;

drop function if exists public.notification_texts(text, jsonb);

-- As 20261215110000 made it, and whether its link can be /t/<code>.
create function public.notification_texts(p_secret text, p_key jsonb)
returns table (phone text, name text, which text, items jsonb, link text, short_link boolean)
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
      short_link := private.knows_short_text_links(due.member_id);
      return next;
    end if;
  end loop;
end;
$$;

revoke all on function public.notification_texts(text, jsonb) from public, anon, authenticated;
grant execute on function public.notification_texts(text, jsonb) to service_role;
