-- ============================================================================
-- Admin › Members › Notifications: how many members turn notifications off
-- ============================================================================
-- An administrator, 2026-12-19: "Can we keep track of how many users disable
-- notifications? let's add a dashboard to add admin under members. I want to
-- see how many people disable SMS notifications. How many disable email
-- notifications how many mute group chats".
--
-- admin_notification_settings(p_days) counts, among active members:
--   texts   who said yes (sms_consents), who still gets them, who stopped
--           (themselves or by replying STOP) and who stopped in the period.
--           Counts only: the table is never shown to administrators, and no
--           number or name leaves it (20261129100000).
--   email   who has each of Me › Settings › Email's switches off
--           (email_messages, email_roundup, email_event_reminders,
--           email_waiting), who has any and all four off, and who switched each off
--           or on in the period. The switches keep no time, so from now on
--           each change is kept in private.notification_switches.
--   push    who has notifications on no phone or browser (no
--           push_subscriptions), and each kind members switched off
--           (push_muted_kinds).
--   mutes   who muted a group chat, how many mutes and in the period, the
--           ten groups muted by most, and who muted a direct conversation,
--           a room or a post's replies.
--
-- Administrators only (sees_admin_site).
-- Expand only: a new table, a trigger on members that only writes to it, and
-- a new function.
--
-- Probe: supabase/tests/who-turns-notifications-off.sql.
-- ============================================================================

-- ------------------------------------------------- each email switch's change
create table if not exists private.notification_switches (
  id bigint generated always as identity primary key,
  member_id uuid not null references public.members (id) on delete cascade,
  setting text not null,
  turned_on boolean not null,
  at timestamptz not null default now()
);

create index if not exists notification_switches_at_idx on private.notification_switches (at);

comment on table private.notification_switches is
  'Each change of a member''s email switch, for Admin › Members › Notifications. See 20261219100000.';

alter table private.notification_switches enable row level security;
revoke all on private.notification_switches from public, anon, authenticated;

create or replace function private.log_email_switches()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.notification_switches (member_id, setting, turned_on)
  select new.id, s.setting, s.now_on
    from (values
      ('email_messages', old.email_messages, new.email_messages),
      ('email_roundup', old.email_roundup, new.email_roundup),
      ('email_event_reminders', old.email_event_reminders, new.email_event_reminders),
      ('email_waiting', old.email_waiting, new.email_waiting)
    ) as s(setting, was_on, now_on)
   where s.was_on is distinct from s.now_on;
  return null;
end;
$$;

drop trigger if exists members_log_email_switches on public.members;
create trigger members_log_email_switches
  after update of email_messages, email_roundup, email_event_reminders, email_waiting
  on public.members
  for each row
  when (old.email_messages is distinct from new.email_messages
        or old.email_roundup is distinct from new.email_roundup
        or old.email_event_reminders is distinct from new.email_event_reminders
        or old.email_waiting is distinct from new.email_waiting)
  execute function private.log_email_switches();

-- ------------------------------------------------------------- the counts
create or replace function public.admin_notification_settings(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365));
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read who turns notifications off.' using errcode = '42501';
  end if;

  return (
    with active as materialized (
      select m.id, m.email_messages, m.email_roundup, m.email_event_reminders, m.email_waiting
        from public.members m
       where m.status = 'active'
    ),
    switched as (
      select w.setting, w.turned_on, count(distinct w.member_id) as n
        from private.notification_switches w
        join active a on a.id = w.member_id
       where w.at > since
       group by 1, 2
    ),
    texts as (
      select c.* from public.sms_consents c join active a on a.id = c.member_id
    ),
    group_mutes as (
      select x.thread_id, x.member_id, x.muted_at
        from public.chat_thread_mutes x
        join public.chat_threads t on t.id = x.thread_id and t.kind = 'group'
        join active a on a.id = x.member_id
    )
    select jsonb_build_object(
      'members', (select count(*) from active),
      'texts', jsonb_build_object(
        'saidYes', (select count(*) from texts),
        'on', (select count(*) from texts where opted_out_at is null),
        'stopped', (select count(*) from texts where opted_out_at is not null),
        'stoppedThemselves', (select count(*) from texts where opted_out_by = 'member'),
        'stoppedByReply', (select count(*) from texts where opted_out_by = 'stop_reply'),
        'stoppedInPeriod', (select count(*) from texts where opted_out_at > since)
      ),
      'email', jsonb_build_object(
        'switches', (
          select jsonb_agg(jsonb_build_object(
                   'setting', s.setting,
                   'off', s.off,
                   'turnedOff', coalesce((select w.n from switched w
                                           where w.setting = s.setting and not w.turned_on), 0),
                   'turnedOn', coalesce((select w.n from switched w
                                          where w.setting = s.setting and w.turned_on), 0))
                 order by s.n)
            from (values
              (1, 'email_messages', (select count(*) from active where not email_messages)),
              (2, 'email_roundup', (select count(*) from active where not email_roundup)),
              (3, 'email_event_reminders', (select count(*) from active where not email_event_reminders)),
              (4, 'email_waiting', (select count(*) from active where not email_waiting))
            ) as s(n, setting, off)),
        'anyOff', (select count(*) from active
                    where not email_messages or not email_roundup
                       or not email_event_reminders or not email_waiting),
        'allOff', (select count(*) from active
                    where not email_messages and not email_roundup
                      and not email_event_reminders and not email_waiting),
        -- Changes are kept from this migration on; null until the first.
        'keptSince', (select min(w.at) from private.notification_switches w)
      ),
      'push', jsonb_build_object(
        'noDevice', (select count(*) from active a
                      where not exists (select 1 from public.push_subscriptions p
                                         where p.member_id = a.id)),
        'mutedKinds', coalesce((
          select jsonb_agg(jsonb_build_object('kind', k.kind, 'members', k.n) order by k.n desc, k.kind)
            from (select pk.kind, count(*) as n
                    from public.push_muted_kinds pk join active a on a.id = pk.member_id
                   group by pk.kind) k), '[]')
      ),
      'mutes', jsonb_build_object(
        'groupMembers', (select count(distinct member_id) from group_mutes),
        'groupMutes', (select count(*) from group_mutes),
        'groupMutedInPeriod', (select count(*) from group_mutes where muted_at > since),
        'topGroups', coalesce((
          select jsonb_agg(jsonb_build_object('name', g.name, 'muted', g.muted, 'members', g.members)
                           order by g.muted desc, g.name)
            from (select t.name, count(*) as muted,
                         (select count(*) from public.chat_thread_members tm
                           where tm.thread_id = t.id) as members
                    from group_mutes gm
                    join public.chat_threads t on t.id = gm.thread_id
                   group by t.id, t.name
                   order by count(*) desc, t.name
                   limit 10) g), '[]'),
        'directMembers', (select count(distinct x.member_id)
                            from public.chat_thread_mutes x
                            join public.chat_threads t on t.id = x.thread_id and t.kind = 'direct'
                            join active a on a.id = x.member_id),
        'roomMembers', (select count(distinct r.member_id)
                          from public.chat_room_mutes r join active a on a.id = r.member_id),
        'topicMembers', (select count(distinct p.member_id)
                           from public.chat_topic_mutes p join active a on a.id = p.member_id)
      )
    )
  );
end;
$$;

revoke all on function public.admin_notification_settings(integer) from public, anon;
grant execute on function public.admin_notification_settings(integer) to authenticated;

comment on function public.admin_notification_settings(integer) is
  'Admin › Members › Notifications: how many active members turned texts, emails, pushes and chats off. Counts only. See 20261219100000.';
