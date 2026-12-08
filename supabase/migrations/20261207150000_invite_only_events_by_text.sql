-- ============================================================================
-- Invite only: nobody needed, the organizer may be on the list, and a text
-- ============================================================================
-- The owner, 2026-12-07: "If I am creating an invite only event, do not
-- require that any guests are specified. Allow the organizer to invite
-- themselves, which is not possible today. Also create a link to send an SMS
-- message. Can be someone outside the club."
--
--   - set_event_visibility (20261206210000's, same arguments and result):
--     Invite only saves with nobody chosen, and keeps the organizer when they
--     choose themselves. Nobody is told they invited themselves.
--   - event_text_invite(): "Invite by text" on an event. A number that signs
--     in already is a member: an invite-only event adds them to its list, as
--     event_invite_list does for an address, and they are told. Any other
--     number goes on the club's invite list under the same rules as Invites'
--     By text (private.add_number_to_invite_list, 20261206120000), naming the
--     event, and the answer is the token for the text the organizer sends
--     from their own phone.
--   - event_text_invite_page(): the texted link, /e/<event>?text=<token>,
--     shows that event to the holder of a live token even when it is
--     private, with who it is from. Its "Accept invite and join the club"
--     goes to Join with the same token, which fills the number in and needs
--     no code (20261206120000).
--   - members_join_their_texted_event: whoever joins on such an invite is
--     added to an invite-only event's list, so they see it once in.
--
-- Expand only: one function remade with the same arguments and results, new
-- functions and a new trigger. The app already shipped calls none of the new.
-- ============================================================================

-- ------------------------------------------------------- saving who sees it
create or replace function public.set_event_visibility(
  p_event uuid,
  p_audience text,
  p_groups uuid[] default '{}'::uuid[],
  p_organizations uuid[] default '{}'::uuid[],
  p_people uuid[] default '{}'::uuid[],
  p_open_to_asks boolean default null::boolean
)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  me uuid := auth.uid();
  target public.events%rowtype;
  groups uuid[] := '{}';
  orgs uuid[] := '{}';
  people uuid[] := '{}';
  bad uuid;
  dates uuid[];
  fresh uuid[] := '{}';
  batch timestamptz := clock_timestamp();
begin
  select * into target from public.events e where e.id = p_event;
  if not found or not private.may_set_visibility(p_event) then
    raise exception 'You cannot change who sees this event.' using errcode = '42501';
  end if;
  if p_audience is null or p_audience not in ('club', 'followers', 'groups', 'organizations', 'people') then
    raise exception 'Choose who can see the event.' using errcode = '22023';
  end if;
  if p_audience = 'followers' and target.organization_id is null then
    raise exception 'Only an organization''s event can be for its members.' using errcode = '22023';
  end if;

  if p_audience = 'groups' then
    select coalesce(array_agg(distinct g), '{}') into groups
      from unnest(coalesce(p_groups, '{}')) g where g is not null;
    if cardinality(groups) = 0 then
      raise exception 'Choose at least one group.' using errcode = '22023';
    end if;
    select g into bad from unnest(groups) g
     where not exists (
       select 1 from public.chat_threads t
        where t.id = g and t.kind = 'group'
          and (public.is_admin() or exists (
                select 1 from public.chat_thread_members m
                 where m.thread_id = t.id and m.member_id = me))
     ) limit 1;
    if bad is not null then
      raise exception 'One of those groups is not yours to choose.' using errcode = '42501';
    end if;
  elsif p_audience = 'organizations' then
    select coalesce(array_agg(distinct o), '{}') into orgs
      from unnest(coalesce(p_organizations, '{}')) o where o is not null;
    if cardinality(orgs) = 0 then
      raise exception 'Choose at least one organization.' using errcode = '22023';
    end if;
    if cardinality(orgs) > 20 then
      raise exception 'Choose 20 organizations at most.' using errcode = '22023';
    end if;
    select o into bad from unnest(orgs) o
     where not exists (
       select 1 from public.organizations x
        where x.id = o and x.removed_at is null
          and (public.is_admin() or public.speaks_for(x.id))
     ) limit 1;
    if bad is not null then
      raise exception 'You can choose only organizations you are an org admin of.' using errcode = '42501';
    end if;
  elsif p_audience = 'people' then
    -- Nobody yet is fine, and so is the organizer (the owner, 2026-12-07).
    select coalesce(array_agg(distinct p), '{}') into people
      from unnest(coalesce(p_people, '{}')) p where p is not null;
    if cardinality(people) > 500 then
      raise exception 'Invite 500 people at most.' using errcode = '22023';
    end if;
    select p into bad from unnest(people) p
     where not exists (select 1 from public.members m where m.id = p and m.status = 'active')
        or (p <> me and public.members_blocked(me, p))
     limit 1;
    if bad is not null then
      raise exception 'One of those members cannot be invited.' using errcode = 'P0002';
    end if;
  end if;

  -- This date, and in a series every later one.
  select coalesce(array_agg(e.id), '{}') into dates
    from public.events e
   where e.id = target.id
      or (target.series_id is not null and e.series_id = target.series_id
          and e.start_time >= target.start_time);

  -- Whoever is newly invited, but the one inviting.
  select coalesce(array_agg(p), '{}') into fresh
    from unnest(people) p
   where p <> me
     and not exists (select 1 from public.event_invitees i
                      where i.event_id = target.id and i.member_id = p);

  update public.events e set audience = p_audience, updated_at = now()
   where e.id = any (dates);

  delete from public.event_audience_groups g where g.event_id = any (dates);
  insert into public.event_audience_groups (event_id, thread_id)
  select d, g from unnest(dates) d cross join unnest(groups) g;

  delete from public.event_audience_organizations a where a.event_id = any (dates);
  insert into public.event_audience_organizations (event_id, organization_id)
  select d, o from unnest(dates) d cross join unnest(orgs) o;

  delete from public.event_invitees i
   where i.event_id = any (dates) and i.member_id <> all (people);
  insert into public.event_invitees (event_id, member_id, invited_by)
  select d, p, me from unnest(dates) d cross join unnest(people) p
  on conflict (event_id, member_id) do nothing;

  -- Tell whoever is newly invited, as an org admin's notice does
  -- (20261103000000): "<org> invited you to <event>".
  if cardinality(fresh) > 0 and coalesce(target.end_time, target.start_time) > now() then
    if target.organization_id is not null then
      insert into public.event_member_notices as x
        (event_id, member_id, organization_id, first_sent_at, last_sent_at)
      select target.id, f, target.organization_id, batch, batch from unnest(fresh) f
      on conflict (event_id, member_id)
      do update set last_sent_at = excluded.last_sent_at, sends = x.sends + 1;
    end if;
    insert into public.notifications as n
      (member_id, kind, tag, actor_id, event_id, organization_id, detail, created_at)
    select f, 'event_notice', 'notice:' || target.id::text, me, target.id,
           target.organization_id, null, batch
      from unnest(fresh) f
    on conflict (member_id, tag) where read_at is null
    do update set created_at = excluded.created_at, actor_id = excluded.actor_id,
                  detail = null, seen_at = null;
    perform public.push_notify_send(
      'event_notice', jsonb_build_object('event_id', target.id, 'batch', batch));
  end if;

  return cardinality(fresh);
end;
$function$;

-- ------------------------------------------------------------ the token --
-- A texted invite's invite, when it names an event: nothing for any other.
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
     and i.phone is not null
     and not public.is_blocked(i.phone)
   limit 1;
$$;
revoke all on function private.event_text_invite_for_token(text) from public, anon, authenticated;

-- ------------------------------------------------------- invite by text --
-- outcome: 'added' (a new invite; token is the text's), 'member_invited' (a
-- member, now on an invite-only event's list and told), 'member' (a member
-- who can see it already). Refusals are raised, with what to do.
create or replace function public.event_text_invite(
  p_event uuid,
  p_phone text,
  p_name text default null
)
returns table (outcome text, token text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  ev public.events;
  number text := public.normalize_phone(p_phone);
  member uuid;
  vouch uuid;
  created public.invites;
  batch timestamptz := now();
begin
  if me is null or not public.may_change_event(p_event) then
    raise exception 'Only the event''s organizers can invite people to it.' using errcode = '42501';
  end if;
  select * into ev from public.events e where e.id = p_event;
  if number is null or number !~ '^1[0-9]{10}$' then
    raise exception 'Enter a 10-digit US mobile number.' using errcode = '22023';
  end if;

  select m.id into member
    from auth.users u join public.members m on m.id = u.id
   where u.phone = number and m.status = 'active'
   limit 1;
  if member is not null then
    if member = me then
      raise exception 'That is your own number.' using errcode = '22023';
    end if;
    if public.members_blocked(me, member) then
      raise exception 'That member cannot be invited.' using errcode = 'P0002';
    end if;
    if ev.audience <> 'people' then
      return query select 'member'::text, null::text;
      return;
    end if;
    insert into public.event_invitees (event_id, member_id, invited_by)
    values (p_event, member, me)
    on conflict (event_id, member_id) do nothing;
    if not found then
      return query select 'member'::text, null::text;
      return;
    end if;
    if coalesce(ev.end_time, ev.start_time) > now() then
      if ev.organization_id is not null then
        insert into public.event_member_notices as x
          (event_id, member_id, organization_id, first_sent_at, last_sent_at)
        values (ev.id, member, ev.organization_id, batch, batch)
        on conflict (event_id, member_id)
        do update set last_sent_at = excluded.last_sent_at, sends = x.sends + 1;
      end if;
      insert into public.notifications as n
        (member_id, kind, tag, actor_id, event_id, organization_id, detail, created_at)
      values (member, 'event_notice', 'notice:' || ev.id::text, me, ev.id, ev.organization_id,
              null, batch)
      on conflict (member_id, tag) where read_at is null
      do update set created_at = excluded.created_at, actor_id = excluded.actor_id,
                    detail = null, seen_at = null;
      perform public.push_notify_send(
        'event_notice', jsonb_build_object('event_id', ev.id, 'batch', batch));
    end if;
    return query select 'member_invited'::text, null::text;
    return;
  end if;

  -- They join the host organization when they sign up, as event_invite_list.
  if ev.organization_id is not null and (public.is_admin() or public.speaks_for(ev.organization_id)) then
    select o.id into vouch from public.organizations o
     where o.id = ev.organization_id and o.removed_at is null and not o.is_the_club;
  end if;
  created := private.add_number_to_invite_list(
    number, p_name, left('Invited to ' || coalesce(ev.title, 'an event'), 500), vouch);
  update public.invites set event_id = p_event where id = created.id;
  return query select 'added'::text, public.text_invite_link_token(created.id);
end;
$$;
revoke all on function public.event_text_invite(uuid, text, text) from public, anon;
grant execute on function public.event_text_invite(uuid, text, text) to authenticated;
comment on function public.event_text_invite(uuid, text, text) is
  'An event''s Invite by text: a member is invited to an invite-only event; any other number gets a club invite naming the event and the token to text. See 20261207150000.';

-- ------------------------------------------------------- the page opens --
-- As event_invite_page, for a texted link: the event, the name it was sent
-- to and who sent it. Volatile: it notes the link opened.
create or replace function public.event_text_invite_page(p_token text)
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
  inviter_name text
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
         im.display_name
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
     and i.phone is not null
  on conflict (event_id, member_id) do nothing;
  return new;
end;
$$;
revoke all on function private.join_texted_event() from public, anon, authenticated;

drop trigger if exists members_join_their_texted_event on public.members;
create trigger members_join_their_texted_event
  after insert on public.members
  for each row
  when (new.invite_id is not null)
  execute function private.join_texted_event();
