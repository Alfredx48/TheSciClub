-- Check prior reminders once across members. Preserve both steps and the weekly cutoff.
-- Undo with supabase/undo/20261220020000.sql.
create or replace function public.profile_reminders_notify()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  insert into public.profile_reminders (member_id, step, sent_on)
  select m.id, 'profile', today
    from public.members m
    left join (
      select member_id from public.profile_reminders
       group by member_id
      having count(*) >= 5 or max(sent_on) > today - 7
    ) excluded_members on excluded_members.member_id = m.id
   where not (public.member_details_done(m) and public.member_profile_done(m))
     and m.status = 'active'
     and m.type <> 'organization'
     and not m.is_seed
     and m.created_at <= now() - interval '2 days'
     and excluded_members.member_id is null
     and not exists (
       select 1 from public.push_muted_kinds x
        where x.member_id = m.id and x.kind = 'profile_reminder'
     )
  on conflict do nothing;
  if found then
    perform public.push_notify_send('profile_reminder', jsonb_build_object('day', today));
  end if;
end;
$$;
revoke all on function public.profile_reminders_notify() from public, anon, authenticated;
