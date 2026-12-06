-- ============================================================================
-- Asking for an invite with a phone number, the email optional
-- ============================================================================
-- The owner, 2026-12-06: somebody who tried to join by a texted code and is not
-- on the list asks for an invite with that number, an email only if they want;
-- an answered request puts the number on the list. A pending invite for a
-- number already lets a phone sign-up in (20261130100000); nothing sends a
-- text, so the request form tells them to sign in by text again.
--
--   - invite_requests.phone: 1 and ten digits, or null. email may now be null
--     when there is a phone. private.invite_request_asks likewise, so the daily
--     limit counts a number as it counts an address.
--   - request_invite and request_club_invite gain a version with p_phone (no
--     default, so a call without it still finds the old one). The old ones
--     hand on to it with no number and behave as before.
--   - invite_requests_for_me(): my_invite_requests with the phone. The old one
--     leaves out requests without an email, which the app already shipped
--     could not answer.
--   - invite_from_request(): the invite for a request, made out to its email
--     and its number (either may be missing), by the create_my_invite rules,
--     and the request marked invited. The app emails the link when there is an
--     address, as before.
--
-- Expand only: a new column, a not-null dropped (old callers always send an
-- email), new functions, and old ones replaced with the same arguments and
-- results.
-- ============================================================================

alter table public.invite_requests
  add column if not exists phone text check (phone is null or phone ~ '^1[0-9]{10}$');
alter table public.invite_requests alter column email drop not null;
alter table public.invite_requests drop constraint if exists invite_requests_email_or_phone;
alter table public.invite_requests
  add constraint invite_requests_email_or_phone check (email is not null or phone is not null);
create index if not exists invite_requests_phone_day_idx
  on public.invite_requests (phone, created_at) where phone is not null;

comment on column public.invite_requests.phone is
  'The number they asked with: 1 and ten digits. Answering puts it on the invite list. 20261206100000.';

alter table private.invite_request_asks add column if not exists phone text;
alter table private.invite_request_asks alter column email drop not null;
create index if not exists invite_request_asks_phone_idx
  on private.invite_request_asks (phone, created_at) where phone is not null;

-- ------------------------------------------------------------ asking --
create or replace function public.request_invite(
  p_organization uuid,
  p_admin uuid,
  p_name text,
  p_email text,
  p_note text,
  p_phone text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_name text := nullif(btrim(coalesce(p_name, '')), '');
  address text := public.normalize_email(nullif(btrim(coalesce(p_email, '')), ''));
  number text := public.normalize_phone(nullif(btrim(coalesce(p_phone, '')), ''));
  clean_note text := nullif(btrim(coalesce(p_note, '')), '');
  made uuid;
begin
  if not exists (
    select 1
      from public.organizations o
      join public.organization_representatives r on r.organization_id = o.id and r.member_id = p_admin
      join public.members m on m.id = r.member_id and m.status = 'active' and not m.is_seed
     where o.id = p_organization and o.removed_at is null and (o.can_invite or o.is_the_club)
  ) then
    raise exception 'Choose somebody from the list to ask.' using errcode = '22023';
  end if;
  if clean_name is null or char_length(clean_name) > 100 then
    raise exception 'Say your name.' using errcode = '22023';
  end if;
  number := nullif(number, '');
  if number is not null and number !~ '^1[0-9]{10}$' then
    raise exception 'Enter a US mobile number.' using errcode = '22023';
  end if;
  address := nullif(address, '');
  if (address is null and number is null)
     or (address is not null and not private.valid_email(address)) then
    raise exception 'Enter an email address the invite can be sent to.' using errcode = '22023';
  end if;
  if clean_note is not null and char_length(clean_note) > 500 then
    raise exception 'Keep the note to 500 characters.' using errcode = '22023';
  end if;
  -- Counted by asking, not by row: asking again only refreshes the open row.
  delete from private.invite_request_asks a where a.created_at < now() - interval '2 days';
  if (select count(*) from private.invite_request_asks a
       where (a.email = address::extensions.citext or a.phone = number)
         and a.created_at > now() - interval '1 day') >= 3
     or (select count(*) from private.invite_request_asks a
          where a.created_at > now() - interval '1 day') >= 300 then
    raise sqlstate 'PGRST' using
      message = json_build_object(
        'code', 'P0001', 'message', 'Too many requests today. Try again tomorrow.',
        'details', null, 'hint', null)::text,
      detail = json_build_object('status', 429, 'headers', json_build_object())::text;
  end if;
  insert into private.invite_request_asks (email, phone) values (address, number);
  -- Said the same either way: a blocked address or number is accepted and goes nowhere.
  if (address is not null and public.is_blocked_email(address))
     or (number is not null and public.is_blocked(number)) then
    return;
  end if;

  -- Asking again refreshes the open request with that address or number.
  select q.id into made
    from public.invite_requests q
   where q.organization_id = p_organization
     and q.status = 'open'
     and (q.email = address::extensions.citext or q.phone = number)
   order by q.created_at desc
   limit 1
   for update;

  if made is null then
    insert into public.invite_requests (organization_id, admin_id, name, email, phone, note)
    values (p_organization, p_admin, clean_name, address, number, clean_note)
    returning id into made;
  else
    update public.invite_requests q
       set admin_id = p_admin, name = clean_name, note = clean_note,
           email = coalesce(address::extensions.citext, q.email),
           phone = coalesce(number, q.phone),
           created_at = now()
     where q.id = made;
  end if;

  insert into public.notifications as n (member_id, kind, tag, organization_id, detail)
  select x.id, 'invite_request', 'invite_request:' || p_organization::text, p_organization, clean_name
    from (
      select p_admin as id
      union
      select d.member_id from private.invite_request_desk d
        join public.organization_representatives dr
          on dr.member_id = d.member_id and dr.organization_id = p_organization
        join public.members dm on dm.id = d.member_id and dm.status = 'active'
    ) x
  on conflict (member_id, tag) where read_at is null
  do update set created_at = clock_timestamp(), count = n.count + 1, detail = excluded.detail,
                seen_at = null;

  perform public.push_notify_send('invite_request', jsonb_build_object('id', made));
end;
$$;
revoke all on function public.request_invite(uuid, uuid, text, text, text, text) from public;
grant execute on function public.request_invite(uuid, uuid, text, text, text, text) to anon, authenticated;

-- As before: an email, and no number.
create or replace function public.request_invite(
  p_organization uuid,
  p_admin uuid,
  p_name text,
  p_email text,
  p_note text
)
returns void
language sql
security definer
set search_path = ''
as $$
  select public.request_invite(p_organization, p_admin, p_name,
    coalesce(p_email, ''), p_note, null::text);
$$;
revoke all on function public.request_invite(uuid, uuid, text, text, text) from public;
grant execute on function public.request_invite(uuid, uuid, text, text, text) to anon, authenticated;

create or replace function public.request_club_invite(
  p_name text,
  p_email text,
  p_note text,
  p_phone text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  club uuid;
  who uuid;
begin
  select o.id into club
    from public.organizations o
   where o.is_the_club and o.removed_at is null
   order by o.created_at
   limit 1;

  select r.member_id into who
    from public.organization_representatives r
    join public.members m on m.id = r.member_id and m.status = 'active' and not m.is_seed
    left join private.invite_request_desk d on d.member_id = r.member_id
   where r.organization_id = club
   order by (d.member_id is not null) desc, r.created_at, r.member_id
   limit 1;

  if club is null or who is null then
    raise exception 'Requests are not being taken right now. Please try again later.'
      using errcode = '55000';
  end if;

  perform public.request_invite(club, who, p_name, p_email, p_note, p_phone);
end;
$$;
revoke all on function public.request_club_invite(text, text, text, text) from public;
grant execute on function public.request_club_invite(text, text, text, text) to anon, authenticated;

-- As before: an email, and no number.
create or replace function public.request_club_invite(p_name text, p_email text, p_note text)
returns void
language sql
security definer
set search_path = ''
as $$
  select public.request_club_invite(p_name, coalesce(p_email, ''), p_note, null::text);
$$;
revoke all on function public.request_club_invite(text, text, text) from public;
grant execute on function public.request_club_invite(text, text, text) to anon, authenticated;

-- ------------------------------------------------------------ reading --
create or replace function public.invite_requests_for_me()
returns table (
  id uuid,
  organization_id uuid,
  organization_name text,
  asked text,
  name text,
  email text,
  phone text,
  note text,
  created_at timestamptz
)
language sql
security definer
stable
set search_path = ''
as $$
  select q.id, q.organization_id, o.name, split_part(btrim(a.display_name), ' ', 1),
         q.name, q.email::text, q.phone, q.note, q.created_at
    from public.invite_requests q
    join public.organizations o on o.id = q.organization_id and o.removed_at is null
    left join public.members a on a.id = q.admin_id
   where q.status = 'open'
     and public.speaks_for(q.organization_id)
   order by q.created_at desc;
$$;
revoke all on function public.invite_requests_for_me() from public, anon;
grant execute on function public.invite_requests_for_me() to authenticated;

-- The app already shipped reads this one and answers by email only.
create or replace function public.my_invite_requests()
returns table (
  id uuid,
  organization_id uuid,
  organization_name text,
  asked text,
  name text,
  email text,
  note text,
  created_at timestamptz
)
language sql
security definer
stable
set search_path = ''
as $$
  select q.id, q.organization_id, o.name, split_part(btrim(a.display_name), ' ', 1),
         q.name, q.email::text, q.note, q.created_at
    from public.invite_requests q
    join public.organizations o on o.id = q.organization_id and o.removed_at is null
    left join public.members a on a.id = q.admin_id
   where q.status = 'open'
     and q.email is not null
     and public.speaks_for(q.organization_id)
   order by q.created_at desc;
$$;

-- ------------------------------------------------------------ answering --
-- The invite for a request: its email and its number, either may be missing.
-- An email goes through create_my_invite (its rules, its "already on the list"
-- 23505), then the number is added to that invite; a number alone is checked
-- by the same rules here. The app sends the email, if there is one.
create or replace function public.invite_from_request(
  p_request uuid,
  p_organization uuid default null
)
returns public.invites
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  q public.invite_requests;
  chosen uuid := p_organization;
  created public.invites;
  why text;
begin
  select * into q
    from public.invite_requests r
   where r.id = p_request and r.status = 'open' and public.speaks_for(r.organization_id)
   for update;
  if q.id is null then
    raise exception 'That request has been answered already.' using errcode = 'P0002';
  end if;
  why := q.name || ' (asked for an invite)';

  if q.phone is not null then
    if public.is_blocked(q.phone) then
      raise exception 'That number is blocked from the club and cannot be invited';
    end if;
    if exists (
      select 1 from public.invites i where i.phone = q.phone and i.status in ('pending', 'consumed')
    ) then
      raise exception 'That number is already on the list' using errcode = '23505';
    end if;
  end if;

  if q.email is not null then
    created := public.create_my_invite(
      raw_email => q.email::text, p_name => q.name, note => why, p_organization => chosen);
    if q.phone is not null then
      update public.invites set phone_raw = q.phone where id = created.id returning * into created;
    end if;
  else
    -- create_my_invite's rules, for a number.
    perform pg_advisory_xact_lock(hashtext('create_my_invite'), hashtext(me::text));
    if me is null
       or not exists (select 1 from public.my_invite_permissions() p where p.can_invite)
       or not (
         (select p.unlimited from public.my_invite_permissions() p)
         or public.live_invite_count(me) < public.mentor_invite_limit()
       ) then
      raise exception 'You cannot add another invite.' using errcode = '42501';
    end if;
    if chosen is not null then
      if not (
        public.speaks_for(chosen)
        or public.is_admin()
        or exists (
          select 1
            from public.organization_members om
            join public.organizations o on o.id = om.organization_id
           where om.organization_id = chosen
             and om.member_id = me
             and om.left_at is null
             and om.denied_at is null
             and o.removed_at is null
             and not o.joins_need_approval
        )
      ) then
        raise exception 'You cannot invite for that organization.' using errcode = '42501';
      end if;
    end if;
    insert into public.invites (phone_raw, invited_by_member_id, note, for_organization_id, invitee_name)
    values (q.phone, me, why, chosen, nullif(left(btrim(q.name), 80), ''))
    returning * into created;
  end if;

  update public.invite_requests r
     set status = 'invited', answered_at = now(), answered_by = me
   where r.id = q.id;
  return created;
end;
$$;
revoke all on function public.invite_from_request(uuid, uuid) from public, anon;
grant execute on function public.invite_from_request(uuid, uuid) to authenticated;

comment on function public.invite_from_request(uuid, uuid) is
  'The invite for an invite request, to its email and its number, by the create_my_invite rules; marks the request invited. See 20261206100000.';
