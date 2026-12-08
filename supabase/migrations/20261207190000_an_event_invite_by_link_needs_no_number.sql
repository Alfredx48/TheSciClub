-- ============================================================================
-- An event's invitation by text or any app: one tap, no number
-- ============================================================================
-- The owner, 2026-12-07, on Invite by text (20261207150000): "Let's just have
-- a button to create a text to someone through any app", then "Just create the
-- text or message, I can modify it", and no name or number to fill in first.
--
-- So the invitation is a link of its own with no address behind it: one tap
-- makes it, and the organizer sends it by Messages or any other app to whoever
-- they choose there. It works once, as a texted one does:
--
--   - invites.by_link marks such an invite. It has no email and no number;
--     invites_email_or_phone now lets a by_link invite have neither, and
--     invites_link_has_no_address keeps it that way.
--   - Its token is kept in private.invite_text_links, as a texted invite's is,
--     so the event's page finds it (/e/<id>?text=<token>), and its hash in
--     invites.token_hash, so Join takes it as it takes an emailed invite's
--     token (/join?invite=<token>): the sign-up hook lets in a live, unclaimed
--     token whatever the address, claim_invite ties it to the new account and
--     the members insert trigger uses it up. Nothing there changes.
--   - event_link_invite(): the organizer's tap. The rules are a texted
--     invite's: whoever may change the event, and may still invite, under the
--     same limit.
--   - private.event_text_invite_for_token() and event_text_invite_page() take
--     a by_link token too; the page says which it is (by_number), so its
--     Accept goes to Join with the number or with the token.
--   - private.join_texted_event() puts whoever joins by it on the event's list.
--
-- Expand only: a column with a default, a check loosened for the new kind
-- only, new functions, and event_text_invite_page remade with one more column
-- (it is on no live database yet: 20261207150000). The app already shipped
-- calls none of these and never makes a by_link invite.
-- ============================================================================

alter table public.invites
  add column if not exists by_link boolean not null default false;

comment on column public.invites.by_link is
  'An event invitation sent by the organizer as a link, by any app: no email and no number, opened by its token once. See 20261207190000.';

alter table public.invites drop constraint if exists invites_email_or_phone;
alter table public.invites
  add constraint invites_email_or_phone
  check (email is not null or phone_raw is not null or by_link);

alter table public.invites drop constraint if exists invites_link_has_no_address;
alter table public.invites
  add constraint invites_link_has_no_address
  check (not by_link or (email is null and phone_raw is null));

-- ------------------------------------------------------- the live link --
-- As 20261207150000, with a by_link invite too.
create or replace function private.event_text_invite_for_token(p_token text)
returns public.invites
language sql
stable
security definer
set search_path = ''
as $$
  select i.*
    from private.invite_text_links l
    join public.invites i on i.id = l.invite_id
   where l.token = btrim(coalesce(p_token, ''))
     and i.status = 'pending'
     and i.claimed_by is null
     and i.event_id is not null
     and (
       (i.phone is not null and not public.is_blocked(i.phone))
       or (i.by_link and i.email is null and i.phone is null)
     )
   limit 1;
$$;
revoke all on function private.event_text_invite_for_token(text) from public, anon, authenticated;

-- -------------------------------------------------------- the one tap --
create or replace function public.event_link_invite(p_event uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  ev public.events;
  vouch uuid;
  -- 16 random bytes, base64url without padding: 22 characters.
  t text := translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_');
  created uuid;
begin
  if me is null or not public.may_change_event(p_event) then
    raise exception 'Only the event''s organizers can invite people to it.' using errcode = '42501';
  end if;
  select * into ev from public.events e where e.id = p_event;

  -- create_my_invite's rules, as private.add_number_to_invite_list keeps them.
  perform pg_advisory_xact_lock(hashtext('create_my_invite'), hashtext(me::text));
  if not exists (select 1 from public.my_invite_permissions() p where p.can_invite)
     or not (
       (select p.unlimited from public.my_invite_permissions() p)
       or public.live_invite_count(me) < public.mentor_invite_limit()
     ) then
    raise exception 'You cannot add another invite.' using errcode = '42501';
  end if;

  -- They join the host organization when they sign up, as event_invite_list.
  if ev.organization_id is not null and (public.is_admin() or public.speaks_for(ev.organization_id)) then
    select o.id into vouch from public.organizations o
     where o.id = ev.organization_id and o.removed_at is null and not o.is_the_club;
  end if;

  insert into public.invites (by_link, invited_by_member_id, note, for_organization_id, event_id, token_hash)
  values (true, me, left('Invited to ' || coalesce(ev.title, 'an event'), 500), vouch, p_event,
          encode(extensions.digest(t, 'sha256'), 'hex'))
  returning id into created;
  insert into private.invite_text_links (invite_id, token) values (created, t);
  return t;
end;
$$;
revoke all on function public.event_link_invite(uuid) from public, anon;
grant execute on function public.event_link_invite(uuid) to authenticated;
comment on function public.event_link_invite(uuid) is
  'An event''s invitation by text or any app: a club invite with no address, naming the event, and the token for its link. See 20261207190000.';

-- ------------------------------------------------------- the page opens --
-- As 20261207150000, saying whether the invite is for a number.
drop function if exists public.event_text_invite_page(text);
create function public.event_text_invite_page(p_token text)
returns table (
  id uuid,
  title text,
  description text,
  description_html text,
  start_time timestamptz,
  end_time timestamptz,
  all_day boolean,
  timezone text,
  location text,
  city text,
  state text,
  event_format text,
  url text,
  registration_url text,
  photo_path text,
  photo_alt text,
  more_photos jsonb,
  organization_id uuid,
  organization_name text,
  organization_short_code text,
  organization_logo_path text,
  takes_rsvps boolean,
  access_details text,
  cancelled_at timestamptz,
  guest_name text,
  inviter_name text,
  by_number boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  inv public.invites := private.event_text_invite_for_token(p_token);
begin
  if inv.id is null then
    return;
  end if;
  update public.invites set link_opened_at = now()
   where invites.id = inv.id and link_opened_at is null;
  return query
  select e.id, e.title, e.description, e.description_html, e.start_time, e.end_time,
         e.all_day, e.timezone, e.location, e.city, e.state, e.event_format, e.url,
         e.registration_url, e.photo_path, e.photo_alt, e.more_photos,
         o.id, o.name, o.short_code, o.logo_path,
         false, e.access_details, e.cancelled_at,
         nullif(btrim(inv.invitee_name), ''),
         im.display_name,
         inv.phone is not null
    from public.events e
    left join public.organizations o on o.id = e.organization_id and o.removed_at is null
    left join public.members im on im.id = inv.invited_by_member_id
   where e.id = inv.event_id;
end;
$$;
revoke all on function public.event_text_invite_page(text) from public;
grant execute on function public.event_text_invite_page(text) to anon, authenticated;

-- ------------------------------------------------------- once they join --
create or replace function private.join_texted_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.event_invitees (event_id, member_id, invited_by)
  select i.event_id, new.id, i.invited_by_member_id
    from public.invites i
    join public.events e on e.id = i.event_id and e.audience = 'people'
   where i.id = new.invite_id
     and i.email is null
     and (i.phone is not null or i.by_link)
  on conflict (event_id, member_id) do nothing;
  return new;
end;
$$;
revoke all on function private.join_texted_event() from public, anon, authenticated;
