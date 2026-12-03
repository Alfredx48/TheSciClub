-- ============================================================================
-- Create email: the message can be changed, saved by name, opened again, and
-- sent in the app
-- ============================================================================
-- The owner, 2026-12-03: "When an admin clicks on create an e-mail, let them
-- first adjust the message and potentially save it for re-use. We can
-- default to the current message, but let them adjust the subject and body
-- … If clicked and the message has been modified, ask the admin if they want
-- to save this message as the message for future e-mails. If they say save,
-- let them name the message for reuse later. Maybe also have a button for
-- open, where you get to select a message to send.. Also let's create an
-- option to send the message inside the app (which will now create an e-mail
-- that they have a message)".
--
-- Saved messages are the administrators' together: any of them can open
-- one, and saving under a name that is there already replaces it. Each keeps
-- {first name}, {my name} and {profile link} as written; the card fills them
-- in for the member, the administrator and their link (share-refs.ts). Create
-- email starts with the message the administrator saved last, or the club's
-- own (mentor-ask-email.ts) when they have saved none.
--
-- Send in the app is a direct message from the administrator, written by the
-- app as any other (chat_messages), so the member's notifications, and an
-- email when they have none (20261202160000), follow as for any message. It
-- counts as sent: admin_member_ask_sent_in_app keeps it as Confirm sent
-- does, marked 'app', and Create email is grey for 72 hours after it.
--
-- Expand only: a new table and functions; share_link_sends gains a column
-- with a default, and admin_member_asks keeps its signature and keys and
-- gains one (sentHow).
--
-- Probe: supabase/tests/create-email-saved-messages.sql.
-- ============================================================================

create table public.admin_email_messages (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  subject text not null check (char_length(subject) <= 200),
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  saved_by uuid references public.members (id) on delete set null,
  saved_at timestamptz not null default now()
);

create unique index admin_email_messages_name_key
  on public.admin_email_messages (lower(btrim(name)));
create index admin_email_messages_saved_by_idx
  on public.admin_email_messages (saved_by, saved_at desc);

comment on table public.admin_email_messages is
  'Messages administrators saved by name for Create email on a member''s page, with {first name}, {my name} and {profile link} left to fill in. See 20261203100000.';

alter table public.admin_email_messages enable row level security;
revoke all on table public.admin_email_messages from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- The saved messages, the newest first, with who saved each.
-- ----------------------------------------------------------------------------
create function public.admin_email_messages()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id,
           'name', e.name,
           'subject', e.subject,
           'body', e.body,
           'by', case when a.id is null then null
                      else jsonb_build_object('id', a.id, 'name', a.display_name) end,
           'at', e.saved_at
         ) order by e.saved_at desc), '[]'::jsonb)
    into result
    from public.admin_email_messages e
    left join public.members a on a.id = e.saved_by;
  return result;
end;
$$;

comment on function public.admin_email_messages() is
  'The messages administrators saved for Create email, newest first. See 20261203100000.';

revoke all on function public.admin_email_messages() from public, anon;
grant execute on function public.admin_email_messages() to authenticated;

-- ----------------------------------------------------------------------------
-- Save: a new name adds one; a name already there (in any case) is replaced.
-- ----------------------------------------------------------------------------
create function public.admin_email_message_save(p_name text, p_subject text, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  saved uuid;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) = 0 then
    raise exception 'Give the message a name.' using errcode = '22023';
  end if;
  insert into public.admin_email_messages as e (name, subject, body, saved_by)
  values (btrim(p_name), coalesce(p_subject, ''), coalesce(p_body, ''), me)
  on conflict (lower(btrim(name))) do update
     set name = excluded.name,
         subject = excluded.subject,
         body = excluded.body,
         saved_by = excluded.saved_by,
         saved_at = now()
  returning e.id into saved;
  return saved;
end;
$$;

comment on function public.admin_email_message_save(text, text, text) is
  'Saves a message for Create email under a name, replacing one of the same name. See 20261203100000.';

revoke all on function public.admin_email_message_save(text, text, text) from public, anon;
grant execute on function public.admin_email_message_save(text, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- Delete a saved message. Any administrator, as any can replace one.
-- ----------------------------------------------------------------------------
create function public.admin_email_message_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  delete from public.admin_email_messages where id = p_id;
end;
$$;

comment on function public.admin_email_message_delete(uuid) is
  'Deletes a message saved for Create email. See 20261203100000.';

revoke all on function public.admin_email_message_delete(uuid) from public, anon;
grant execute on function public.admin_email_message_delete(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- Sent in the app: a Confirm sent the app makes itself, after the message.
-- ----------------------------------------------------------------------------
alter table public.share_link_sends
  add column if not exists how text not null default 'email'
    check (how in ('email', 'app'));

comment on column public.share_link_sends.how is
  '''email'': Confirm sent after Create email; ''app'': sent as a direct message in the app. See 20261203100000.';

create function public.admin_member_ask_sent_in_app(p_member uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  link uuid;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  -- The card asks for the link (share_link) as it opens, so it is there.
  select l.id into link
    from public.share_links l
   where l.member_id = me and l.kind = 'ask' and l.how = 'email' and l.target = p_member::text;
  if link is null then
    raise exception 'Open the member''s page again, then send.' using errcode = '22023';
  end if;
  -- Two presses in a breath are one.
  if exists (
    select 1 from public.share_link_sends s
     where s.link_id = link and s.at > now() - interval '1 minute'
  ) then
    return;
  end if;
  -- As a press of Create email, so admin_member_asks lists it.
  insert into public.share_link_taps (link_id) values (link);
  insert into public.share_link_sends (link_id, how) values (link, 'app');
end;
$$;

comment on function public.admin_member_ask_sent_in_app(uuid) is
  'An administrator sent the Create email message to this member as a direct message in the app; kept as sent. See 20261203100000.';

revoke all on function public.admin_member_ask_sent_in_app(uuid) from public, anon;
grant execute on function public.admin_member_ask_sent_in_app(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- admin_member_asks (20261130150000), saying how the latest one went.
-- Same signature and keys, and sentHow.
-- ----------------------------------------------------------------------------
create or replace function public.admin_member_asks(p_member uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'by', jsonb_build_object('id', a.id, 'name', a.display_name),
           'at', t.last_at,
           'times', t.n,
           'sentAt', s.last_at,
           'sends', coalesce(s.n, 0),
           'sentHow', s.last_how,
           'openedAt', v.at,
           'came', v.came,
           'clickedAt', coalesce(c.last_at, v.at),
           'clicks', case when c.n > 0 then c.n when v.at is not null then 1 else 0 end,
           'backAt', coalesce(c.back_at, case when v.came in ('returned', 'joined') then v.at end),
           'signedOutAt', z.at
         ) order by greatest(t.last_at, s.last_at) desc nulls last), '[]'::jsonb)
    into result
    from public.share_links l
    join public.members a on a.id = l.member_id
    join lateral (
      select max(x.at) as last_at, count(*) as n
        from public.share_link_taps x where x.link_id = l.id
    ) t on t.n > 0
    left join lateral (
      select max(y.at) as last_at, count(*) as n,
             (array_agg(y.how order by y.at desc))[1] as last_how
        from public.share_link_sends y where y.link_id = l.id
    ) s on true
    left join public.share_link_visits v on v.link_id = l.id and v.member_id = p_member
    -- Every click of the email's link by this member.
    left join lateral (
      select max(o.at) as last_at, count(*) as n,
             max(o.at) filter (where o.came in ('returned', 'joined')) as back_at
        from public.share_link_opens o where o.link_id = l.id and o.member_id = p_member
    ) c on true
    -- Opened on a device not signed in: likely the member, before signing in.
    left join lateral (
      select max(y.at) as at
        from public.share_link_visits y where y.link_id = l.id and y.member_id is null
    ) z on true
   where l.kind = 'ask' and l.target = p_member::text;
  return result;
end;
$$;
