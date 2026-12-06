-- ============================================================================
-- One administrator texts the invitation; the others see that it went
-- ============================================================================
-- The owner, 2026-12-06: "make sure multiple admins don't sms text the user.
-- if one clicks, it should grey the option for the rest."
--
-- A request answered with a number (20261206100000) stays on Invites, for
-- everybody who speaks for its organization, until the person joins: "Text
-- them the invitation" from the administrator's own phone. The first to text
-- or copy it marks the request; the rest see who did, and the button greyed.
--
--   - invite_requests.invite_id: the invite invite_from_request made.
--     invite_requests.texted_at, texted_by: who sent the invitation, and when.
--   - invite_from_request() records invite_id (same arguments and result).
--   - invite_requests_for_me() also lists answered requests with a number
--     whose invite is still pending, from the last 30 days, with who added
--     them and who texted. It was new in 20261206100000 and is on no live
--     database yet, so it is dropped and made again with the new columns.
--   - mark_request_texted(): the first caller marks it and gets null; a later
--     one gets the first name of whoever did.
--
-- Expand only: new columns, a new function, and one replaced with the same
-- arguments and results. The app already shipped reads none of this.
-- ============================================================================

alter table public.invite_requests
  add column if not exists invite_id uuid references public.invites (id) on delete set null,
  add column if not exists texted_at timestamptz,
  add column if not exists texted_by uuid references public.members (id) on delete set null;

comment on column public.invite_requests.texted_at is
  'When an administrator texted the invitation from their own phone, so the others do not. 20261206110000.';

-- As 20261206100000, recording the invite on the request.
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
     set status = 'invited', answered_at = now(), answered_by = me, invite_id = created.id
   where r.id = q.id;
  return created;
end;
$$;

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
  texted_by text
)
language sql
security definer
stable
set search_path = ''
as $$
  select q.id, q.organization_id, o.name, split_part(btrim(a.display_name), ' ', 1),
         q.name, q.email::text, q.phone, q.note, q.created_at, q.status,
         split_part(btrim(ab.display_name), ' ', 1),
         q.texted_at, split_part(btrim(t.display_name), ' ', 1)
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

create or replace function public.mark_request_texted(p_request uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  who text;
begin
  update public.invite_requests q
     set texted_at = now(), texted_by = auth.uid()
   where q.id = p_request
     and q.status = 'invited'
     and q.phone is not null
     and q.texted_at is null
     and public.speaks_for(q.organization_id);
  if found then
    return null;
  end if;
  select coalesce(nullif(split_part(btrim(m.display_name), ' ', 1), ''), 'Another administrator')
    into who
    from public.invite_requests q
    left join public.members m on m.id = q.texted_by
   where q.id = p_request and q.texted_at is not null and public.speaks_for(q.organization_id);
  if who is null then
    raise exception 'That request is no longer waiting for a text.' using errcode = 'P0002';
  end if;
  return who;
end;
$$;
revoke all on function public.mark_request_texted(uuid) from public, anon;
grant execute on function public.mark_request_texted(uuid) to authenticated;

comment on function public.mark_request_texted(uuid) is
  'The first administrator to text an invitation marks the request (null); later callers get that one''s first name. See 20261206110000.';
