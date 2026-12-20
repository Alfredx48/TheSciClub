-- Check delivery eligibility in batches. Undo: supabase/undo/20261219010000.sql
-- Resolve the same zone as private.member_timezone using unique place keys.
create or replace function private.notification_emails_due(p_now timestamptz default now())
returns table (member_id uuid, which text, ids uuid[])
language sql
stable
security definer
set search_path = ''
as $$
  with pending as materialized (
    select n.id, n.member_id, n.thread_id, n.kind, n.created_at, e.through
      from public.notifications n
      left join private.notification_emailed e on e.notification_id = n.id
     where n.read_at is null
       and n.kind in ('direct', 'group', 'mention', 'important', 'event_changed',
                      'reply', 'reply_participant', 'group_add')
       -- To whoever marked a message Important, who has not acknowledged: not news.
       and not (n.kind = 'important' and n.detail is not distinct from 'waiting')
       and (e.through is null or n.created_at > e.through)
       and not exists (
         select 1 from public.chat_thread_mutes x
          where x.thread_id = n.thread_id and x.member_id = n.member_id
       )
  ),
  recipients as materialized (
    select m.id, m.email_messages, m.email_event_reminders, m.email_roundup, m.zip, m.state, m.city
      from (select distinct member_id from pending) p
      join public.members m on m.id = p.member_id
     where m.status = 'active'
  ),
  -- Resolve each set of coordinates once, including members with only a state.
  zones as materialized (
    select array_agg(m.id) as members,
           coalesce(private.state_timezone(m.state, coalesce(z.latitude, city.latitude),
                                           coalesce(z.longitude, city.longitude)),
                    'America/Los_Angeles') as tz
      from recipients m
      left join public.zip_places z on z.zip = m.zip and z.state is not distinct from m.state
      left join public.city_places city on city.city_key = lower(btrim(m.city)) and city.state = m.state
     -- Same eligibility as confirmed_email / email_unproven. No address leaves this check.
     where exists (select from auth.users u where u.id = m.id
                    and u.email is not null and u.email_confirmed_at is not null)
       and not exists (select from private.unproven_emails u where u.account = m.id)
     group by m.state, coalesce(z.latitude, city.latitude), coalesce(z.longitude, city.longitude)
  ),
  r as materialized (
    select m.*, z.tz,
           exists (select 1 from public.push_subscriptions s where s.member_id = m.id) as pushed
      from zones z cross join lateral unnest(z.members) a(id)
      join recipients m on m.id = a.id
     where (p_now at time zone z.tz)::time >= '08:00' and (p_now at time zone z.tz)::time < '21:00'
  ),
  c as (
    select r.id, r.email_messages, r.email_event_reminders, r.email_roundup, r.pushed, r.tz,
           p_now at time zone r.tz as local_now,
           n.id as nid, n.kind,
           -- When it first needed telling: a conversation's first message
           -- since it was read or last emailed; anything else, its row.
           case when n.kind in ('direct', 'group') then (
             select min(cm.created_at)
               from public.chat_messages cm
               join public.chat_thread_members tm
                 on tm.thread_id = cm.thread_id and tm.member_id = r.id
              where cm.thread_id = n.thread_id
                and cm.created_at > greatest(tm.last_read_at, tm.joined_at,
                                             coalesce(n.through, '-infinity'))
                and cm.author_id is distinct from r.id
                and cm.removed_at is null
           ) else n.created_at end as since
      from r
      join pending n on n.member_id = r.id
  ),
  roundup as (
    select c.id as member_id, array_agg(c.nid) as ids
      from c
     where c.email_roundup
       and c.since is not null
       and c.local_now::time >= '08:00' and c.local_now::time < '12:00'
       and not exists (
         select 1 from private.notification_emails_sent s
          where s.member_id = c.id and s.which = 'roundup'
            and (s.sent_at at time zone c.tz)::date = c.local_now::date
       )
       and case
         when c.pushed then
           (c.kind in ('direct', 'mention', 'reply') and c.since <= p_now - interval '12 hours')
           or (c.kind = 'important' and c.since <= p_now - interval '24 hours')
         else c.kind <> 'event_changed' or c.email_event_reminders
       end
     group by c.id
  ),
  instant as (
    select c.id as member_id, array_agg(c.nid) as ids
      from c
     where not c.pushed
       and c.id not in (select roundup.member_id from roundup)
       and c.local_now::time >= '08:00' and c.local_now::time < '21:00'
       and c.since is not null and c.since <= p_now - interval '10 minutes'
       and ((c.kind in ('direct', 'group', 'mention', 'important') and c.email_messages)
            or (c.kind = 'event_changed' and c.email_event_reminders))
     group by c.id, c.tz
    having bool_or(c.kind in ('important', 'event_changed'))
        or (select count(*) from private.notification_emails_sent s
             where s.member_id = c.id and s.which = 'instant'
               and (s.sent_at at time zone c.tz)::date = (p_now at time zone c.tz)::date) < 2
  )
  select roundup.member_id, 'roundup', roundup.ids from roundup
  union all
  select instant.member_id, 'instant', instant.ids from instant;
$$;

create or replace function private.notification_texts_due(p_now timestamptz default now())
returns table (member_id uuid, which text, ids uuid[])
language sql
stable
security definer
set search_path = ''
as $$
  with pending as materialized (
    select n.id, n.member_id, n.thread_id, n.kind, n.created_at, e.through
      from public.notifications n
      left join private.notification_emailed e on e.notification_id = n.id
     where n.read_at is null
       and n.kind in ('direct', 'group', 'mention', 'important', 'event_changed',
                      'reply', 'reply_participant', 'group_add')
       -- To whoever marked a message Important, who has not acknowledged: not news.
       and not (n.kind = 'important' and n.detail is not distinct from 'waiting')
       and (e.through is null or n.created_at > e.through)
       -- Something new on it in the last three days. A conversation or post
       -- moves its row forward with each new message, so it counts then too.
       and n.created_at > p_now - interval '3 days'
       and not exists (
         select 1 from public.chat_thread_mutes x
          where x.thread_id = n.thread_id and x.member_id = n.member_id
       )
  ),
  recipients as materialized (
    select m.id, m.email_messages, m.email_event_reminders, m.email_roundup, m.zip, m.state, m.city
      from (select distinct member_id from pending) p
      join public.members m on m.id = p.member_id
     where m.status = 'active'
  ),
  -- Resolve each set of coordinates once, including members with only a state.
  zones as materialized (
    select array_agg(m.id) as members,
           coalesce(private.state_timezone(m.state, coalesce(z.latitude, city.latitude),
                                           coalesce(z.longitude, city.longitude)),
                    'America/Los_Angeles') as tz
      from recipients m
      left join public.zip_places z on z.zip = m.zip and z.state is not distinct from m.state
      left join public.city_places city on city.city_key = lower(btrim(m.city)) and city.state = m.state
     -- No email the club can use, and a yes to texts not taken back.
     where (private.confirmed_email(m.id) is null or private.email_unproven(m.id))
       and exists (select 1 from public.sms_consents s
                    where s.member_id = m.id and s.opted_out_at is null)
     group by m.state, coalesce(z.latitude, city.latitude), coalesce(z.longitude, city.longitude)
  ),
  r as materialized (
    select m.*, z.tz,
           exists (select 1 from public.push_subscriptions s where s.member_id = m.id) as pushed
      from zones z cross join lateral unnest(z.members) a(id)
      join recipients m on m.id = a.id
     where (p_now at time zone z.tz)::time >= '08:00' and (p_now at time zone z.tz)::time < '21:00'
  ),
  c as (
    select r.id, r.email_messages, r.email_event_reminders, r.email_roundup, r.pushed, r.tz,
           p_now at time zone r.tz as local_now,
           n.id as nid, n.kind,
           -- When it first needed telling: a conversation's first message
           -- since it was read or last emailed; anything else, its row.
           case when n.kind in ('direct', 'group') then (
             select min(cm.created_at)
               from public.chat_messages cm
               join public.chat_thread_members tm
                 on tm.thread_id = cm.thread_id and tm.member_id = r.id
              where cm.thread_id = n.thread_id
                and cm.created_at > greatest(tm.last_read_at, tm.joined_at,
                                             coalesce(n.through, '-infinity'))
                and cm.author_id is distinct from r.id
                and cm.removed_at is null
           ) else n.created_at end as since
      from r
      join pending n on n.member_id = r.id
  ),
  roundup as (
    select c.id as member_id, array_agg(c.nid) as ids
      from c
     where c.email_roundup
       and c.since is not null
       and c.local_now::time >= '08:00' and c.local_now::time < '12:00'
       and not exists (
         select 1 from private.notification_emails_sent s
          where s.member_id = c.id and s.which = 'roundup'
            and (s.sent_at at time zone c.tz)::date = c.local_now::date
       )
       and case
         when c.pushed then
           (c.kind in ('direct', 'mention', 'reply') and c.since <= p_now - interval '12 hours')
           or (c.kind = 'important' and c.since <= p_now - interval '24 hours')
         else c.kind <> 'event_changed' or c.email_event_reminders
       end
     group by c.id
  ),
  instant as (
    select c.id as member_id, array_agg(c.nid) as ids
      from c
     where not c.pushed
       and c.id not in (select roundup.member_id from roundup)
       and c.local_now::time >= '08:00' and c.local_now::time < '21:00'
       and c.since is not null and c.since <= p_now - interval '10 minutes'
       and ((c.kind in ('direct', 'group', 'mention', 'important') and c.email_messages)
            or (c.kind = 'event_changed' and c.email_event_reminders))
     group by c.id, c.tz
    having bool_or(c.kind in ('important', 'event_changed'))
        or (select count(*) from private.notification_emails_sent s
             where s.member_id = c.id and s.which = 'instant'
               and (s.sent_at at time zone c.tz)::date = (p_now at time zone c.tz)::date) < 2
  )
  select roundup.member_id, 'roundup', roundup.ids from roundup
  union all
  select instant.member_id, 'instant', instant.ids from instant;
$$;

create or replace function public.notification_emails_send()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The due functions can only return unread rows. Older unread items can
  -- still belong in the same roundup as a recent one, so keep them in emails_due.
  if not exists (
    select from public.notifications n
     where n.read_at is null and n.created_at > now() - interval '3 days'
       and not (n.kind = 'important' and n.detail is not distinct from 'waiting')
       and not exists (select from private.notification_emailed e
                        where e.notification_id = n.id and e.through >= n.created_at)
       and n.kind in ('direct','group','mention','important','event_changed',
                      'reply','reply_participant','group_add')
  ) then return; end if;
  -- One qualifying item is enough to wake delivery. Bound the sample before
  -- checking members. A miss falls through to the full email and text checks.
  -- The worker always selects recipients using the full rules.
  if exists (
    with candidate as materialized (
      select n.member_id, n.thread_id, n.kind, e.through
        from public.notifications n
        left join private.notification_emailed e on e.notification_id = n.id
       where n.read_at is null and n.created_at > now() - interval '3 days'
         and n.kind in ('direct','group','reply','reply_participant','group_add','mention')
         and (e.through is null or n.created_at > e.through)
       limit 16
    ), recipients as materialized (
      select distinct m.id, m.email_roundup, m.zip, m.city, m.state,
             n.kind in ('direct','group') as chat
        from candidate n join public.members m on m.id=n.member_id
       where m.status='active'
         and not exists (select from public.chat_thread_mutes x
                          where x.thread_id=n.thread_id and x.member_id=m.id)
         and not exists (select from public.push_subscriptions s where s.member_id=m.id)
         and exists (select from auth.users u where u.id=m.id
                      and u.email is not null and u.email_confirmed_at is not null)
         and not exists (select from private.unproven_emails u where u.account=m.id)
         and case when n.kind in ('direct','group') then m.email_messages and exists (
           select from public.chat_thread_members tm
             join public.chat_messages cm on cm.thread_id=tm.thread_id
            where tm.thread_id=n.thread_id and tm.member_id=m.id
              and cm.created_at > greatest(tm.last_read_at, tm.joined_at,
                                           coalesce(n.through, '-infinity'))
              and cm.created_at <= now() - interval '10 minutes'
              and cm.author_id is distinct from m.id and cm.removed_at is null
         ) else m.email_roundup end
    ), checked as materialized (
      select m.id, m.chat, m.email_roundup,
             coalesce(private.state_timezone(m.state, coalesce(z.latitude, city.latitude),
                                              coalesce(z.longitude, city.longitude)),
                      'America/Los_Angeles') as tz
        from recipients m
        left join public.zip_places z on z.zip=m.zip and z.state is not distinct from m.state
        left join public.city_places city on city.city_key=lower(btrim(m.city)) and city.state=m.state
    )
    select from checked c
     where (now() at time zone c.tz)::time >= '08:00'
       and (now() at time zone c.tz)::time < '21:00'
       -- For these kinds a roundup, when due, always contains the sampled
       -- item. Otherwise an eligible chat can trigger an instant email.
       and ((c.email_roundup and (now() at time zone c.tz)::time < '12:00'
             and not exists (select from private.notification_emails_sent s
                              where s.member_id=c.id and s.which='roundup'
                                and (s.sent_at at time zone c.tz)::date=(now() at time zone c.tz)::date))
            or (c.chat and (select count(*) from private.notification_emails_sent s
                             where s.member_id=c.id and s.which='instant'
                               and (s.sent_at at time zone c.tz)::date=(now() at time zone c.tz)::date) < 2))
  ) then
    perform public.push_notify_send('notification_email', jsonb_build_object('at', now()));
    return;
  end if;
  if exists (
    select 1 from private.notification_emails_due() d
      join public.notifications n on n.id = any(d.ids)
     where n.created_at > now() - interval '3 days'
  ) or (exists (select from public.sms_consents where opted_out_at is null) and exists (
    select 1 from private.notification_texts_due() d
      join public.notifications n on n.id = any(d.ids)
     where n.created_at > now() - interval '3 days'
  )) then
    perform public.push_notify_send('notification_email', jsonb_build_object('at', now()));
  end if;
end;
$$;
