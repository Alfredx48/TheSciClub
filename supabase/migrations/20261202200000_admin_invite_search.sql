-- Admin › Invites can be searched by name, number and email (the owner,
-- 2026-12-02), and a used invite names the member's id so the screen can
-- link to their profile.
--
-- admin_invite_page gains p_search (null or blank: every row, as before) and
-- two columns, held_by_id and invitee_name. The return type changes, so the
-- function is dropped and made again; a caller sending the old three
-- arguments still matches.
--
-- A search matches the invited address, the name the invite was given, the
-- name of whoever joined on it or claims it, and (three digits or more) any
-- number on the invite or on that member.

drop function if exists public.admin_invite_page(text, integer, integer);

create function public.admin_invite_page(
  p_part text default 'listed',
  p_limit integer default 50,
  p_offset integer default 0,
  p_search text default null
)
returns table (
  id uuid,
  phone text,
  phone_raw text,
  status text,
  note text,
  created_at timestamptz,
  consumed_at timestamptz,
  invited_by_organization text,
  invited_by_member text,
  invited_by_member_is_admin boolean,
  claimable_name text,
  seed_member_id uuid,
  held_by text,
  held_by_status text,
  has_account boolean,
  account_created_at timestamptz,
  email extensions.citext,
  claimed_by uuid,
  claimed_at timestamptz,
  sent_at timestamptz,
  joined_while_open boolean,
  from_qr_code boolean,
  qr_event_name text,
  times integer,
  total bigint,
  held_by_id uuid,
  invitee_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  part text := coalesce(p_part, 'listed');
  q text := nullif(btrim(coalesce(p_search, '')), '');
  pattern text;
  digits text;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  if part not in ('listed', 'withdrawn') then
    raise exception 'Unknown part: %', p_part using errcode = '22023';
  end if;
  if q is not null then
    pattern := '%' || replace(replace(replace(left(q, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%';
    digits := regexp_replace(q, '\D', '', 'g');
    if char_length(digits) < 3 then
      digits := null;
    end if;
  end if;

  return query
  with listed_keys as (
    select lower(coalesce(l.email::text, l.phone, l.id::text)) as key
      from public.invites l
     where l.status <> 'revoked'
  ),
  revoked as (
    select r.id, r.created_at, lower(coalesce(r.email::text, r.phone, r.id::text)) as key
      from public.invites r
     where r.status = 'revoked'
  ),
  withdrawn as (
    select distinct on (r.key) r.id, r.created_at, count(*) over (partition by r.key)::integer as times
      from revoked r
     where not exists (select 1 from listed_keys k where k.key = r.key)
       and not exists (select 1 from public.blocked_emails b where lower(b.email::text) = r.key)
     order by r.key, r.created_at desc, r.id desc
  ),
  chosen as (
    select i.id, i.created_at, 1 as times
      from public.invites i
     where part = 'listed' and i.status <> 'revoked'
    union all
    select w.id, w.created_at, w.times
      from withdrawn w
     where part = 'withdrawn'
  ),
  matching as (
    select c.id, c.created_at, c.times
      from chosen c
      join public.invites i on i.id = c.id
     where q is null
        or i.email::text ilike pattern
        or i.invitee_name ilike pattern
        or (digits is not null and regexp_replace(
              concat_ws(' ', i.phone, i.phone_raw, i.invitee_phone), '\D', '', 'g'
            ) like '%' || digits || '%')
        or exists (
          select 1
            from public.members m
           where (m.invite_id = i.id or m.id = i.seed_member_id
                  or (i.phone is not null and m.phone = i.phone))
             and (m.display_name ilike pattern
                  or (digits is not null
                      and regexp_replace(coalesce(m.phone, ''), '\D', '', 'g') like '%' || digits || '%'))
        )
  ),
  -- Materialized so the account lookups below run for this page's rows only.
  page as materialized (
    select c.id, c.created_at, c.times, count(*) over () as total
      from matching c
     order by c.created_at desc, c.id desc
     limit least(greatest(coalesce(p_limit, 50), 1), 200)
    offset greatest(coalesce(p_offset, 0), 0)
  )
  select
    i.id,
    i.phone,
    i.phone_raw,
    i.status,
    i.note,
    i.created_at,
    i.consumed_at,
    o.name,
    inviter.display_name,
    inviter.is_admin,
    claim.display_name,
    i.seed_member_id,
    holder.display_name,
    holder.status,
    account.created_at is not null,
    account.created_at,
    i.email,
    i.claimed_by,
    i.claimed_at,
    i.sent_at,
    i.joined_while_open,
    (i.qr_code_id is not null),
    qr.event_name,
    pg.times,
    pg.total,
    holder.id,
    i.invitee_name
  from page pg
  join public.invites i on i.id = pg.id
  left join public.organizations o on o.id = i.invited_by_organization_id
  left join public.members inviter on inviter.id = i.invited_by_member_id
  left join public.members claim on claim.id = i.seed_member_id
  left join public.qr_codes qr on qr.id = i.qr_code_id
  left join lateral (
    select h.id, h.display_name, h.status
      from public.members h
     where h.invite_id = i.id
        or (i.phone is not null and h.phone = i.phone)
     order by coalesce(h.invite_id = i.id, false) desc
     limit 1
  ) holder on true
  left join lateral (
    select coalesce(
             private.account_created_at_for_invite(i.claimed_by, i.email::text),
             private.account_created_at(i.phone)
           ) as created_at
  ) account on true
  order by pg.created_at desc, pg.id desc;
end;
$$;

comment on function public.admin_invite_page(text, integer, integer, text) is
  'A page of admin_invites, listed or withdrawn by address, newest first, with the total; p_search matches address, names and numbers. Administrators only. See 20261202200000.';

revoke all on function public.admin_invite_page(text, integer, integer, text) from public, anon;
grant execute on function public.admin_invite_page(text, integer, integer, text) to authenticated;
