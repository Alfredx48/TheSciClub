-- ============================================================================
-- An administrator reads what somebody wrote when they asked for an invite
-- ============================================================================
-- The owner, 2026-12-08: "For people that request invites, let's make sure to
-- show the note they sent in admin so we know how they came to the club."
--
-- The request form asks "How did you hear about the club?" and keeps the
-- answer in invite_requests.note (20261029030000). Only the org admin answering
-- the request saw it: the invite made from it says "<name> (asked for an
-- invite)", and the request is deleted 90 days after it is answered
-- (20261029060000), so once somebody joined, the admin pages said only
-- "asked for an invite".
--
--   - invites.request_note: the note, copied onto the invite the request was
--     answered with, so it stays as long as the invite does. A request answered
--     by invite_from_request names its invite (invite_id); one answered by
--     emailing an invite first and then marking the request invited (the app's
--     Invites, for an email) does not, so the newest invite to its email or
--     number made since the request is taken.
--   - A trigger copies it when a request is marked invited; the requests kept
--     now are copied once, below.
--   - admin_invite_request_notes(p_member): for the admin site and the app's
--     admin pages, each note with its invite and the account it belongs to:
--     the invite's member, or for a request not answered yet, the account with
--     its email or number. Gated on sees_admin_site(), as the admin site's
--     other reads (20261204185000).
--
-- Expand only: a new column, a new trigger and a new function.
-- ============================================================================

alter table public.invites add column if not exists request_note text
  check (request_note is null or char_length(request_note) between 1 and 500);

comment on column public.invites.request_note is
  'What they wrote ("How did you hear about the club?") when they asked for the invite this answered. 20261208150000.';

-- The invite a request was answered with: the one it names, or the newest to
-- its email or number made since it was sent.
create or replace function private.invite_for_request(q public.invite_requests)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select i.id from public.invites i where i.id = q.invite_id),
    (select i.id
       from public.invites i
      where i.created_at >= q.created_at
        and ((q.email is not null and lower(i.email::text) = lower(q.email::text))
             or (q.phone is not null and i.phone = q.phone))
      order by i.created_at desc, i.id desc
      limit 1)
  );
$$;

revoke all on function private.invite_for_request(public.invite_requests)
  from public, anon, authenticated;

create or replace function private.copy_invite_request_note()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.note is not null and new.status = 'invited' then
    update public.invites i
       set request_note = new.note
     where i.id = private.invite_for_request(new)
       and i.request_note is null;
  end if;
  return new;
end;
$$;

revoke all on function private.copy_invite_request_note() from public, anon, authenticated;

drop trigger if exists invite_requests_copy_note on public.invite_requests;
create trigger invite_requests_copy_note
  after insert or update of status, invite_id on public.invite_requests
  for each row execute function private.copy_invite_request_note();

-- The requests answered so far, oldest first, so a newer one wins nothing it
-- should not: each invite takes the note of the first request that reaches it.
do $$
declare
  q public.invite_requests;
begin
  for q in
    select * from public.invite_requests r
     where r.status = 'invited' and r.note is not null
     order by r.created_at, r.id
  loop
    update public.invites i
       set request_note = q.note
     where i.id = private.invite_for_request(q)
       and i.request_note is null;
  end loop;
end;
$$;

create or replace function public.admin_invite_request_notes(p_member uuid default null)
returns table (
  invite_id uuid,
  member_id uuid,
  note text,
  asked_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return query
    with kept as (
      -- On the invite: kept as long as it is.
      select i.id as invite_id,
             coalesce(m.id, i.claimed_by) as member_id,
             i.request_note as note,
             i.created_at as asked_at
        from public.invites i
        left join public.members m on m.invite_id = i.id
       where i.request_note is not null
    ),
    waiting as (
      -- Still a request: by its email or number.
      select q.invite_id,
             u.id as member_id,
             q.note,
             q.created_at as asked_at
        from public.invite_requests q
        left join auth.users u
          on (q.email is not null and lower(u.email::text) = lower(q.email::text))
          or (q.phone is not null and u.phone = q.phone)
       where q.note is not null
         and not exists (select 1 from kept k
                          where k.note = q.note
                            and (k.invite_id = q.invite_id or k.member_id = u.id))
    )
    select x.invite_id, x.member_id, x.note, x.asked_at
      from (select * from kept union all select * from waiting) x
     where p_member is null or x.member_id = p_member
     order by x.asked_at desc;
end;
$$;

comment on function public.admin_invite_request_notes(uuid) is
  'For the admin pages: what each person who asked for an invite wrote, with the invite and the account it belongs to. See 20261208150000.';

revoke all on function public.admin_invite_request_notes(uuid) from public, anon;
grant execute on function public.admin_invite_request_notes(uuid) to authenticated;
