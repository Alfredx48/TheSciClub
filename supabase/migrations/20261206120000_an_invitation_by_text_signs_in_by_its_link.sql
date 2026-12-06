-- ============================================================================
-- An invitation by text: its link fills in the number and needs no code
-- ============================================================================
-- The owner, 2026-12-06: "When we invite users by sms, there is no reason to
-- confirm sms with a code. they should be able to just onboard with the
-- number. We should also add an option to invite users by sms. Any sms based
-- invite link should auto-fill the phone number."
--
-- An administrator texts the invitation from their own phone (20261206110000).
-- Its link now carries a token of its own, /join?text=<token>: the text went
-- to that number, so opening it stands for the code Auth would have texted,
-- as an emailed invite's link stands for a confirmed address. Join fills the
-- number in, and invite-signup makes the account with the number confirmed
-- (supabase/functions/invite-signup). Once the number has an account the
-- link does nothing more, so it works once.
--
--   - private.invite_text_links: one token per invite, kept as it is (not
--     hashed), so whoever may text it can copy the same link again and an
--     earlier text still works. Nobody reads the table but the functions here.
--   - private.may_text_invite(): who may have an invite's link: whoever made
--     it, the club's administrators, and whoever speaks for the organization
--     of the request it answered. Only while it is pending, for a number.
--   - text_invite_link_token(): the token for such a caller, made the first time.
--   - text_invite_for_token(): for Join, signed out: the number, the name and
--     who it is from, for a live token only; nothing for any other.
--   - private.add_number_to_invite_list(): create_my_invite's rules for a
--     number, taken out of invite_from_request (20261206110000), which now
--     calls it, so the two ways in keep one set of rules.
--   - create_my_text_invite(): Invites' new "By text": a number, a name, and
--     the token to text, in one call. A number that already signs in, or is
--     already on the list, is refused (23505), as is a blocked one.
--   - invite_requests_for_me() also says which invite answered a request. It
--     is on no live database yet (20261206100000), so it is made again.
--
-- Expand only: a table, new functions, one remade with the same arguments and
-- results, and one not yet live. The app already shipped calls none of them.
-- ============================================================================

create table if not exists private.invite_text_links (
  invite_id uuid primary key references public.invites (id) on delete cascade,
  token text not null unique check (char_length(token) between 16 and 64),
  created_at timestamptz not null default now()
);

alter table private.invite_text_links enable row level security;
revoke all on private.invite_text_links from public, anon, authenticated;

comment on table private.invite_text_links is
  'The link token in a texted invitation, kept so it can be copied again. See 20261206120000.';

create or replace function private.may_text_invite(p_invite uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.invites i
     where i.id = p_invite
       and i.status = 'pending'
       and i.claimed_by is null
       and i.phone is not null
       and auth.uid() is not null
       and (
         i.invited_by_member_id = auth.uid()
         or public.is_admin()
         or exists (
           select 1
             from public.invite_requests q
            where q.invite_id = i.id and public.speaks_for(q.organization_id)
         )
       )
  );
$$;

revoke all on function private.may_text_invite(uuid) from public, anon, authenticated;

create or replace function public.text_invite_link_token(p_invite uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  t text;
begin
  if not private.may_text_invite(p_invite) then
    raise exception 'That invitation is not waiting to be texted.' using errcode = 'P0002';
  end if;
  select l.token into t from private.invite_text_links l where l.invite_id = p_invite;
  if t is null then
    -- 16 random bytes, base64url without padding: 22 characters.
    insert into private.invite_text_links (invite_id, token)
    values (p_invite, translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_'))
    on conflict (invite_id) do nothing;
    select l.token into t from private.invite_text_links l where l.invite_id = p_invite;
  end if;
  return t;
end;
$$;

revoke all on function public.text_invite_link_token(uuid) from public, anon;
grant execute on function public.text_invite_link_token(uuid) to authenticated;

comment on function public.text_invite_link_token(uuid) is
  'The token for a pending invite''s texted link, for whoever made it, an administrator, or the organization a request asked. See 20261206120000.';

-- Volatile: it notes the link opened, as invite_details_for_token does.
create or replace function public.text_invite_for_token(p_token text)
returns table (phone text, name text, invited_by text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  found_invite uuid;
begin
  select i.id into found_invite
    from private.invite_text_links l
    join public.invites i on i.id = l.invite_id
   where l.token = btrim(coalesce(p_token, ''))
     and i.status = 'pending'
     and i.claimed_by is null
     and i.phone is not null
     and not public.is_blocked(i.phone);
  if found_invite is null then
    return;
  end if;
  update public.invites i
     set link_opened_at = now()
   where i.id = found_invite and i.link_opened_at is null;
  return query
  select i.phone,
         nullif(btrim(i.invitee_name), ''),
         coalesce(o.name, nullif(split_part(btrim(m.display_name), ' ', 1), ''))
    from public.invites i
    left join public.organizations o on o.id = i.invited_by_organization_id
    left join public.members m on m.id = i.invited_by_member_id
   where i.id = found_invite;
end;
$$;

revoke all on function public.text_invite_for_token(text) from public;
grant execute on function public.text_invite_for_token(text) to anon, authenticated;
-- invite-signup reads it with the service key, to check a link is the number's.
grant execute on function public.text_invite_for_token(text) to service_role;

comment on function public.text_invite_for_token(text) is
  'For a texted invitation''s link: the number, name and who it is from, for a live token only. See 20261206120000.';

-- create_my_invite's rules, for a number (as 20261206110000 had them inline).
create or replace function private.add_number_to_invite_list(
  p_phone text,
  p_name text,
  p_note text,
  p_organization uuid
)
returns public.invites
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  number text := public.normalize_phone(p_phone);
  created public.invites;
begin
  if number is null or number !~ '^1[0-9]{10}$' then
    raise exception 'Enter a 10-digit US mobile number.' using errcode = '22023';
  end if;
  if public.is_blocked(number) then
    raise exception 'That number is blocked from the club and cannot be invited';
  end if;
  if exists (
    select 1 from public.invites i where i.phone = number and i.status in ('pending', 'consumed')
  ) then
    raise exception 'That number is already on the list' using errcode = '23505';
  end if;
  if exists (select 1 from auth.users u where u.phone = number) then
    raise exception 'That number already signs in to an account' using errcode = '23505';
  end if;
  perform pg_advisory_xact_lock(hashtext('create_my_invite'), hashtext(me::text));
  if me is null
     or not exists (select 1 from public.my_invite_permissions() p where p.can_invite)
     or not (
       (select p.unlimited from public.my_invite_permissions() p)
       or public.live_invite_count(me) < public.mentor_invite_limit()
     ) then
    raise exception 'You cannot add another invite.' using errcode = '42501';
  end if;
  if p_organization is not null then
    if not (
      public.speaks_for(p_organization)
      or public.is_admin()
      or exists (
        select 1
          from public.organization_members om
          join public.organizations o on o.id = om.organization_id
         where om.organization_id = p_organization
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
  values (number, me, nullif(btrim(p_note), ''), p_organization, nullif(left(btrim(p_name), 80), ''))
  returning * into created;
  return created;
end;
$$;

revoke all on function private.add_number_to_invite_list(text, text, text, uuid)
  from public, anon, authenticated;

-- As 20261206110000, the number's rules now in add_number_to_invite_list.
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
  if q.email is not null then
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
    created := public.create_my_invite(
      raw_email => q.email::text, p_name => q.name, note => why, p_organization => p_organization);
    if q.phone is not null then
      update public.invites set phone_raw = q.phone where id = created.id returning * into created;
    end if;
  else
    created := private.add_number_to_invite_list(q.phone, q.name, why, p_organization);
  end if;
  update public.invite_requests r
     set status = 'invited', answered_at = now(), answered_by = me, invite_id = created.id
   where r.id = q.id;
  return created;
end;
$$;

create or replace function public.create_my_text_invite(
  p_phone text,
  p_name text default null,
  p_note text default null,
  p_organization uuid default null
)
returns table (invite_id uuid, token text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  created public.invites := private.add_number_to_invite_list(p_phone, p_name, p_note, p_organization);
begin
  return query select created.id, public.text_invite_link_token(created.id);
end;
$$;

revoke all on function public.create_my_text_invite(text, text, text, uuid) from public, anon;
grant execute on function public.create_my_text_invite(text, text, text, uuid) to authenticated;

comment on function public.create_my_text_invite(text, text, text, uuid) is
  'Invites'' By text: puts a number on the list under create_my_invite''s rules and answers the token to text. See 20261206120000.';

drop function if exists public.invite_requests_for_me();
create function public.invite_requests_for_me()
returns table (
  id uuid,
  organization_id uuid,
  organization_name text,
  asked text,
  name text,
  email text,
  phone text,
  note text,
  created_at timestamptz,
  status text,
  added_by text,
  texted_at timestamptz,
  texted_by text,
  invite_id uuid
)
language sql
security definer
stable
set search_path = ''
as $$
  select q.id, q.organization_id, o.name, split_part(btrim(a.display_name), ' ', 1),
         q.name, q.email::text, q.phone, q.note, q.created_at, q.status,
         split_part(btrim(ab.display_name), ' ', 1),
         q.texted_at, split_part(btrim(t.display_name), ' ', 1),
         q.invite_id
    from public.invite_requests q
    join public.organizations o on o.id = q.organization_id and o.removed_at is null
    left join public.members a on a.id = q.admin_id
    left join public.members ab on ab.id = q.answered_by
    left join public.members t on t.id = q.texted_by
   where public.speaks_for(q.organization_id)
     and (
       q.status = 'open'
       or (
         q.status = 'invited'
         and q.phone is not null
         and q.answered_at > now() - interval '30 days'
         and exists (
           select 1 from public.invites i where i.id = q.invite_id and i.status = 'pending'
         )
       )
     )
   order by (q.status = 'open') desc, q.created_at desc;
$$;

revoke all on function public.invite_requests_for_me() from public, anon;
grant execute on function public.invite_requests_for_me() to authenticated;

notify pgrst, 'reload schema';
