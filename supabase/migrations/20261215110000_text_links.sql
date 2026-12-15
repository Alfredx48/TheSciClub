-- ============================================================================
-- Short links in notification texts
-- ============================================================================
-- The owner, 2026-12-15: "Can we shorten the link dramatically? Maybe have
-- texts go to thesciclub.com/t/XXXXX". A notification text (20261215100000)
-- carried the whole address of what it was about, so most were two texts'
-- length and cost twice.
--
-- Each text now gets its own code: five characters from lower-case letters
-- and digits without the ones easily mixed up (0 o 1 l i), about 28 million
-- codes. thesciclub.com/t/<code> asks public.text_link for where it goes and
-- opens it there; the page itself still decides who may see it, as with any
-- link. A code is kept 30 days; after that, or for a code that is not one,
-- the page opens the notifications.
--
-- A code knows only a path in the app (it starts with one "/", so it can
-- never send anybody to another site) and whose text it was in; anybody with
-- the code may ask where it goes, as anybody with the full address could.
--
-- notification_texts gains a link column, so it is dropped and made again;
-- nothing has called it yet outside the test project.
--
-- Undo: supabase/undo/20261215110000.sql
-- ============================================================================

create table if not exists private.text_links (
  code text primary key check (code ~ '^[a-hjkmnp-z2-9]{5}$'),
  path text not null check (path ~ '^/[^/\\]' and length(path) <= 300),
  member_id uuid not null references public.members (id) on delete cascade,
  created_at timestamptz not null default now()
);
revoke all on private.text_links from public, anon, authenticated;

-- A new code for a path, for a member's text.
create or replace function private.new_text_link(p_member uuid, p_path text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  letters constant text := 'abcdefghjkmnpqrstuvwxyz23456789';
  made text;
  bytes bytea;
begin
  loop
    bytes := extensions.gen_random_bytes(5);
    made := '';
    for i in 0..4 loop
      made := made || substr(letters, 1 + get_byte(bytes, i) % length(letters), 1);
    end loop;
    insert into private.text_links (code, path, member_id)
    values (made, p_path, p_member)
    on conflict (code) do nothing;
    if found then
      return made;
    end if;
  end loop;
end;
$$;

revoke all on function private.new_text_link(uuid, text) from public, anon, authenticated;

-- Where a code goes, for /t/<code>: null when it is not one or is too old.
create or replace function public.text_link(p_code text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select l.path from private.text_links l
   where l.code = lower(trim(p_code)) and l.created_at > now() - interval '30 days';
$$;

revoke all on function public.text_link(text) from public;
grant execute on function public.text_link(text) to anon, authenticated;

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
