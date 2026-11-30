-- ============================================================================
-- Texts only to members who said yes
-- ============================================================================
-- The owner, 2026-11-29, for the new Twilio A2P 10DLC campaign. A member can
-- ask for texts on Me: a mobile number and a box, never ticked for them, with
-- the words of src/lib/sms-consent.ts. Nothing sends texts yet.
--
-- The number is kept here, apart from members.phone (the contact number event
-- hosts get). This table is never shown to anybody but its member, to hosts,
-- organizations or administrators, and never shared: the Privacy Policy says
-- so, as carriers require. Replying STOP will set opted_out_at once sending
-- is built.
-- ============================================================================

create table if not exists public.sms_consents (
  member_id uuid primary key references public.members (id) on delete cascade,
  phone text not null check (phone ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  consent_text text not null check (length(consent_text) between 50 and 2000),
  consented_at timestamptz not null default now(),
  opted_out_at timestamptz,
  opted_out_by text check (opted_out_by in ('member', 'stop_reply')),
  check ((opted_out_at is null) = (opted_out_by is null))
);

comment on table public.sms_consents is
  'Who said yes to texts, to which number, with which words, and whether they stopped. Its member only. See 20261129100000.';

alter table public.sms_consents enable row level security;
revoke all on public.sms_consents from public, anon, authenticated;

-- The member's own, for Me. Read even while paused, so Stop texts always shows.
create or replace function public.my_sms_consent()
returns table (phone text, consented_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select c.phone, c.consented_at
  from public.sms_consents c
  where c.member_id = (select auth.uid()) and c.opted_out_at is null;
$$;

-- Saying yes again (a new number, or after stopping) records the new words and time.
create or replace function public.sms_opt_in(p_phone text, p_consent_text text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not public.is_active_member() then
    raise exception 'Only a member can ask for texts.' using errcode = '42501';
  end if;
  insert into public.sms_consents (member_id, phone, consent_text)
  values ((select auth.uid()), p_phone, p_consent_text)
  on conflict (member_id) do update
    set phone = excluded.phone,
        consent_text = excluded.consent_text,
        consented_at = now(),
        opted_out_at = null,
        opted_out_by = null;
end;
$$;

-- Stopping always works, paused or not.
create or replace function public.sms_opt_out()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.sms_consents
  set opted_out_at = now(), opted_out_by = 'member'
  where member_id = (select auth.uid()) and opted_out_at is null;
$$;

revoke all on function public.my_sms_consent() from public, anon;
revoke all on function public.sms_opt_in(text, text) from public, anon;
revoke all on function public.sms_opt_out() from public, anon;
grant execute on function public.my_sms_consent() to authenticated;
grant execute on function public.sms_opt_in(text, text) to authenticated;
grant execute on function public.sms_opt_out() to authenticated;
