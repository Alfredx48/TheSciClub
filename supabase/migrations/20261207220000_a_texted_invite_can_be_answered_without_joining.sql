-- ============================================================================
-- Answering a texted or shared invitation without joining the club
-- ============================================================================
-- The owner, 2026-12-07: "Make it possible to accept without joining the
-- club."
--
-- A texted invitation (20261207150000) or one shared by any app
-- (20261207190000) opened on the event's page and offered only "Accept invite
-- and join the club". Now its page has Going, Maybe and Can't go, as an
-- emailed invite's has (20261114070000), and joining stays on offer.
--
-- Going or Maybe puts them on the event's guest list as a registration, as
-- the public page's form and the organizer's "add a guest" do: a name, an
-- email if they give one (so the event's changes reach them, 20261202120000),
-- and the number a texted invitation went to. The invite points at that
-- registration (invites.event_registration_id), so a second answer by the
-- same link changes it rather than adding another guest. Can't go takes it
-- off the list again and notes the answer (invites.declined_at).
--
-- The link stays live until somebody joins by it, so they can come back to
-- change their answer, or join later.
--
-- Expand only: two new functions. The app already shipped calls neither.
-- ============================================================================

-- The registration a texted or shared invitation's answer made, if it is
-- still theirs (not yet claimed by a member).
create or replace function private.text_invite_registration(inv public.invites)
returns public.event_registrations
language sql
stable
security definer
set search_path = ''
as $$
  select r.*
    from public.event_registrations r
   where r.id = inv.event_registration_id
     and r.event_id = inv.event_id
     and r.member_id is null
   limit 1;
$$;
revoke all on function private.text_invite_registration(public.invites) from public, anon, authenticated;

-- p_status: going, interested or no. Going or Maybe the first time needs a
-- name; after that p_name and p_email change what was given when they are
-- given. Returns the event.
create or replace function public.rsvp_text_invite(
  p_token text,
  p_status text,
  p_name text default null,
  p_email text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  inv public.invites := private.event_text_invite_for_token(p_token);
  cleaned_name text := nullif(btrim(coalesce(p_name, '')), '');
  cleaned_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  reg public.event_registrations;
  made uuid;
begin
  if inv.id is null then
    raise exception 'This invite link has been used or is no longer good.' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('going', 'interested', 'no') then
    raise exception 'Answer Going, Maybe or Can''t go.' using errcode = '22023';
  end if;
  if cleaned_name is not null and char_length(cleaned_name) > 100 then
    raise exception 'That name is too long.' using errcode = '22023';
  end if;
  if cleaned_email is not null
     and (char_length(cleaned_email) > 254 or cleaned_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then
    raise exception 'That email address does not look right.' using errcode = '22023';
  end if;

  -- Serialized per invite, so two quick taps make one guest.
  perform pg_advisory_xact_lock(hashtextextended('rsvp_text_invite:' || inv.id::text, 0));
  select * into inv from public.invites where id = inv.id;
  reg := private.text_invite_registration(inv);

  if p_status = 'no' then
    if reg.id is not null then
      delete from public.event_registrations where id = reg.id;
    end if;
    update public.invites set declined_at = now(), event_registration_id = null where id = inv.id;
    return inv.event_id;
  end if;

  if reg.id is not null then
    if cleaned_email is not null and exists (
      select 1 from public.event_registrations r
       where r.event_id = inv.event_id and lower(r.email::text) = cleaned_email and r.id <> reg.id
    ) then
      raise exception 'That email address is already on this event''s guest list.' using errcode = '22023';
    end if;
    update public.event_registrations
       set status = p_status,
           name = coalesce(cleaned_name, name),
           email = coalesce(cleaned_email, email),
           updated_at = now()
     where id = reg.id;
    update public.invites set declined_at = null where id = inv.id;
    return inv.event_id;
  end if;

  cleaned_name := coalesce(cleaned_name, nullif(btrim(coalesce(inv.invitee_name, '')), ''));
  if cleaned_name is null then
    raise exception 'Give your name, for the host''s guest list.' using errcode = '22023';
  end if;
  if cleaned_email is not null and exists (
    select 1 from public.event_registrations r
     where r.event_id = inv.event_id and lower(r.email::text) = cleaned_email
  ) then
    raise exception 'That email address is already on this event''s guest list.' using errcode = '22023';
  end if;

  insert into public.event_registrations (event_id, name, email, phone, status, added_by)
  values (inv.event_id, cleaned_name, cleaned_email, left(inv.phone_raw, 32), p_status,
          inv.invited_by_member_id)
  returning id into made;
  update public.invites set event_registration_id = made, declined_at = null where id = inv.id;
  return inv.event_id;
end;
$$;
revoke all on function public.rsvp_text_invite(text, text, text, text) from public;
grant execute on function public.rsvp_text_invite(text, text, text, text) to anon, authenticated;

-- Their answer so far, for the page to show: going, interested, no, or null.
create or replace function public.text_invite_answer(p_token text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (private.text_invite_registration(i)).status,
    case when i.declined_at is not null then 'no' end)
    from private.event_text_invite_for_token(p_token) i
   where i.id is not null;
$$;
revoke all on function public.text_invite_answer(text) from public;
grant execute on function public.text_invite_answer(text) to anon, authenticated;
