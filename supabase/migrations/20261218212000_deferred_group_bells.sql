-- Repeat group bells only. New alerts and push claims stay synchronous.
alter table private.chat_delivery_config add column defer_repeats boolean not null default false;
create table private.group_bell_jobs (
  message_id uuid primary key references public.chat_messages(id) on delete cascade,
  queued_at timestamptz not null default clock_timestamp(),
  retry_at timestamptz,
  bell_ids uuid[] not null
);
create index group_bell_jobs_age on private.group_bell_jobs(queued_at);
revoke all on private.group_bell_jobs from public, anon, authenticated, service_role;

-- Each item names an existing bell. Never insert, clear a read or seen
-- marker, or update push state. A retry rolls back the whole batch.
create function private.drain_group_bells() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  jobs integer;
  claimed uuid[];
  oldest timestamptz;
begin
  if not pg_try_advisory_xact_lock(672021, 1) then return -1; end if;
  if not exists (select from private.group_bell_jobs) then
    -- A concurrent enqueue holds the matching shared lock until commit.
    if not pg_try_advisory_xact_lock(672021, 2) then return 0; end if;
    -- Fresh statement snapshot after acquiring the exclusive lock.
    if not exists (select from private.group_bell_jobs) then
      perform cron.alter_job(jobid, active := false)
        from cron.job where jobname='drain-group-bells' and active;
    end if;
    return 0;
  end if;
  select min(queued_at) into oldest from private.group_bell_jobs;
  if oldest < clock_timestamp()-interval '30 seconds' then
    raise warning 'Group notification backlog exceeds 30 seconds';
  end if;
  -- Retry a failed batch one message at a time. Back off only the
  -- failing message so unrelated conversations can continue.
  select array_agg(message_id order by queued_at,message_id) into claimed from (
    select message_id,queued_at from private.group_bell_jobs
     where retry_at is null or retry_at <= clock_timestamp()
     order by queued_at, message_id
     limit case when (select retry_at is not null from private.group_bell_jobs
                       where retry_at is null or retry_at <= clock_timestamp()
                       order by queued_at, message_id limit 1)
                then 1 else 16 end
  ) candidates;
  if claimed is null then return 0; end if;
  begin
  with batch as (
    delete from private.group_bell_jobs j where j.message_id = any(claimed)
    returning *
  ), messages as materialized (
    -- Look up at most 16 message rows before expanding recipient arrays.
    -- Otherwise the planner can scan thread history for every bell ID.
    select m.id as message_id,m.thread_id,m.author_id,m.created_at,j.queued_at,j.bell_ids
      from batch j join public.chat_messages m on m.id=j.message_id
     where m.removed_at is null and m.author_id is not null
  ), expanded as materialized (
    -- Expand each message exactly once, before joining the membership.
    select x.id,m.thread_id,m.queued_at,m.message_id,m.author_id,m.created_at
      from messages m cross join lateral unnest(m.bell_ids) x(id)
  ), targets as materialized (
    select m.*,b.member_id,b.thread_id as bell_thread
      from expanded m join public.notifications b on b.id=m.id
       and b.kind='group'
  ), eligible as (
    select m.id, m.queued_at, m.message_id, m.author_id,
           count(*) over (partition by m.id)::int as delta
      from targets m
      join public.chat_thread_members tm on tm.thread_id=m.thread_id and tm.member_id=m.member_id
      join public.members r on r.id=m.member_id and r.status='active'
     where m.thread_id=m.bell_thread and tm.joined_at <= m.created_at
       and not exists (select from public.member_blocks p
         where (p.blocker_id=r.id and p.blocked_id=m.author_id)
            or (p.blocker_id=m.author_id and p.blocked_id=r.id and not r.is_admin))
  ), latest as (
    select distinct on (id) * from eligible order by id, queued_at desc, message_id desc
  ), locked as materialized (
    select l.* from latest l join public.notifications n on n.id=l.id
     order by n.member_id,n.id for no key update of n nowait
  ), applied as (
    update public.notifications n
       set count=n.count+l.delta,
           created_at=greatest(n.created_at,l.queued_at),
           message_id=case when n.created_at < l.queued_at then l.message_id else n.message_id end,
           actor_id=case when n.created_at < l.queued_at then l.author_id else n.actor_id end
      from locked l where n.id=l.id
    returning n.id
  )
  select count(*) into jobs from batch;
  return jobs;
exception when lock_not_available or deadlock_detected then
  -- Never wait for a bell held by a foreground operation. Roll back the
  -- claim as well as any changes. The next tick retries the same IDs.
  if oldest > clock_timestamp()-interval '15 seconds' then return -2; end if;
  if cardinality(claimed)>1 then
    update private.group_bell_jobs set retry_at='-infinity' where message_id=claimed[1];
  elsif exists(select from private.group_bell_jobs where message_id<>all(claimed)) then
    update private.group_bell_jobs set retry_at=clock_timestamp()+interval '5 seconds' where message_id=any(claimed);
  end if;
  return -2;
when others then
  raise warning 'Group notification batch failed (%), retrying separately',sqlstate;
  update private.group_bell_jobs
     set retry_at=case when cardinality(claimed)=1 then clock_timestamp()+interval '1 minute'
                       else clock_timestamp() end
   where message_id=any(claimed);
  return -3;
  end;
end;
$$;
revoke all on function private.drain_group_bells() from public, anon, authenticated, service_role;

-- Avoid thousands of idle cron history writes. Wake on enqueue.
do $$
declare
  id bigint;
begin
  if exists (select from cron.job where jobname='drain-group-bells') then
    raise exception 'Job name already used';
  end if;
  id := cron.schedule('drain-group-bells','5 seconds','select private.drain_group_bells()');
  perform cron.alter_job(id, active := false);
end;
$$;

create function private.queue_repeat_bells(key_id uuid) returns boolean
language plpgsql security definer set search_path = '' set plan_cache_mode = force_generic_plan as $$
declare
  targets uuid[];
  owed boolean;
  worker bigint;
  awake boolean;
begin
  if not coalesce((select defer_repeats from private.chat_delivery_config),false) then return false; end if;
  select private.chat_delivery_targets(t.id) into targets
    from public.chat_messages m join public.chat_threads t on t.id=m.thread_id
   where m.id=key_id and t.kind='group';
  if targets is null then return false; end if;
  if not pg_try_advisory_xact_lock_shared(672021,2) then return false; end if;
  select jobid,active into worker,awake from cron.job where jobname='drain-group-bells';
  if worker is null then return false; end if;
  if not awake and exists(select from private.group_bell_jobs) then
    perform cron.alter_job(worker, active := true);
    awake := true;
  end if;
  -- An older feature migration may have replaced the reader. Fall back
  -- until the pending-count projection has been restored.
  if exists (select from private.group_bell_jobs where queued_at < clock_timestamp()-interval '30 seconds')
     or not exists (select from pg_catalog.pg_proc
       where oid='public.my_notifications(timestamptz,integer)'::regprocedure
         and prosrc like '%from private.bells_with_repeats n%')
  then return false; end if;

  -- Evaluate viewing, mute, block and mention rules once for both paths.
  with viewing as materialized (
    select v.member_id from private.chat_viewing v
      join public.chat_messages msg on msg.thread_id=v.thread_id
     where msg.id=key_id and v.until > clock_timestamp()
  ), recipients(member_id,kind,tag,actor_id,thread_id,message_id,pushed_at,pushed_message) as materialized (
      select tm.member_id, t.kind, 'thread:' || t.id::text, m.author_id, t.id, m.id,
             w.at, case when w.at is not null then m.id end
        from public.chat_messages m
        join public.chat_threads t on t.id = m.thread_id
        join public.chat_thread_members tm
          on tm.thread_id = t.id and tm.member_id is distinct from m.author_id
        join public.members r on r.id = tm.member_id and r.status = 'active'
        cross join lateral (
          select case when tm.last_read_at > clock_timestamp() - interval '30 seconds'
                      then null
                      -- Only mentions (20261113150000): a push only when it names them.
                      when exists (
                        select 1 from public.chat_thread_mention_only q
                         where q.thread_id = t.id and q.member_id = tm.member_id
                      ) and not private.message_names(m.body, tm.member_id)
                      then null
                      else clock_timestamp() end as at
        ) w
       where m.id = key_id and m.removed_at is null
         -- Looking at the conversation now (20261212110000): no bell row, so
         -- no push and no dot, for a message already on their screen.
         and not exists (
           select 1 from viewing v where v.member_id=r.id
         )
         and not exists (
           select 1 from public.chat_thread_mutes x where x.thread_id = t.id and x.member_id = r.id
         )
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id = m.author_id)
               or (b.blocker_id = m.author_id and b.blocked_id = r.id and not r.is_admin)
         )
  ), routed as materialized (
    select c.*, b.id as deferred_id
      from recipients c
      left join lateral (
        -- Serialize the eligibility decision with seeing/reading the bell.
        -- A conflicting change retries through the synchronous upsert.
        select b.id from public.notifications b
       where b.member_id=c.member_id and b.tag=c.tag and b.thread_id=c.thread_id
       and b.kind='group' and b.read_at is null and b.seen_at is null
       and b.created_at > now()-interval '29 days'
       and (c.pushed_at is null or b.pushed_at > c.pushed_at-interval '2 minutes')
       and not (c.member_id=any(targets))
       -- An old actor who became hidden can turn a repeat into a first wake.
       and not exists (select from public.member_blocks mb
         where (mb.blocker_id=c.member_id and mb.blocked_id=b.actor_id)
            or (mb.blocker_id=b.actor_id and mb.blocked_id=c.member_id))
       and not exists (select from public.push_subscriptions s where s.member_id=c.member_id)
       for share of b nowait
      ) b on true
  ), queued as (
    insert into private.group_bell_jobs(message_id,bell_ids)
      select key_id, array_agg(deferred_id) from routed where deferred_id is not null
      having count(*) > 0
  ), up as (
      insert into public.notifications as n (
        member_id, kind, tag, actor_id, thread_id, message_id, pushed_at, pushed_message
      )
      select member_id, kind, tag, actor_id, thread_id, message_id, pushed_at, pushed_message
        from routed where deferred_id is null order by member_id
      on conflict (member_id, tag) where read_at is null
      do update set
        created_at = clock_timestamp(),
        count = n.count + 1,
        actor_id = excluded.actor_id,
        message_id = excluded.message_id,
        post_id = excluded.post_id,
        detail = excluded.detail,
        grant_id = excluded.grant_id,
        seen_at = null,
        pushed_at = case
          when excluded.pushed_at is not null
           and (n.pushed_at is null or n.pushed_at <= excluded.pushed_at - interval '2 minutes')
          then excluded.pushed_at else n.pushed_at end,
        pushed_message = case
          when excluded.pushed_at is not null
           and (n.pushed_at is null or n.pushed_at <= excluded.pushed_at - interval '2 minutes')
          then excluded.pushed_message else n.pushed_message end
      returning n.member_id, n.pushed_message
    )
    select exists (
      select 1 from up join public.push_subscriptions s on s.member_id = up.member_id
       where up.pushed_message = key_id
    ) into owed;
    -- push_notify_send skips the request when nobody is owed one.
    perform set_config('sciclub.message_push', case when owed then 'yes' else 'no' end, true);
  if not awake and exists (select from private.group_bell_jobs where message_id=key_id) then
    perform cron.alter_job(worker, active := true);
  end if;
  return true;
exception when others then
  -- Both paths roll back together before the original writer runs.
  raise warning 'Using synchronous group notifications (%)', sqlstate;
  return false;
end;
$$;
revoke all on function private.queue_repeat_bells(uuid) from public, anon, authenticated, service_role;

do $patch$
declare
  src text := pg_get_functiondef('public.notifications_record(text,jsonb)'::regprocedure);
  anchor text := $a$  if p_event = 'message' then
    with up as ($a$;
begin
  if array_length(string_to_array(src, anchor), 1) is distinct from 2 then
    raise exception 'Unexpected message notification writer';
  end if;
  execute replace(src, anchor, $b$  if p_event = 'message' then
    if private.queue_repeat_bells(key_id) then
      return;
    end if;
    with up as ($b$);
end;
$patch$;

-- A member may sign back in before the worker runs. Resolve pending
-- counts and the newest preview in the same snapshot as the bell read.
-- The public reader still applies its own membership and block filters.
do $view$
begin
  execute format($sql$create view private.bells_with_repeats as
select b.id,b.member_id,b.kind,b.thread_id,b.topic_id,b.post_id,b.event_id,
       b.organization_id,b.report_id,b.joined_id,b.detail,b.seen_at,b.read_at,
       b.grant_id,b.introduction_id,b.calendar_invite_id,b.organization_request_id,
       b.family_link_id,b.tag,b.pushed_at,b.pushed_message,
       b.count+coalesce(q.delta,0) as count,
       greatest(b.created_at,q.queued_at) as created_at,
       case when b.created_at<q.queued_at then q.message_id else b.message_id end as message_id,
       case when b.created_at<q.queued_at then q.author_id else b.actor_id end as actor_id%s
  from public.notifications b
  left join lateral (
    select j.queued_at,j.message_id,m.author_id,count(*) over ()::int as delta
      from private.group_bell_jobs j
      join public.chat_messages m on m.id=j.message_id
      join public.chat_thread_members tm on tm.thread_id=m.thread_id and tm.member_id=b.member_id
      join public.members r on r.id=b.member_id and r.status='active'
     where b.kind='group' and (b.read_at is null or b.read_at >= (select min(queued_at) from private.group_bell_jobs))
       and b.id=any(j.bell_ids) and b.thread_id=m.thread_id
       and m.removed_at is null and m.author_id is not null
       and tm.joined_at<=m.created_at
       and not exists (select from public.member_blocks p
         where (p.blocker_id=r.id and p.blocked_id=m.author_id)
            or (p.blocker_id=m.author_id and p.blocked_id=r.id and not r.is_admin))
     order by j.queued_at desc,j.message_id desc limit 1
  ) q on true
 where b.member_id=(select auth.uid())
   and b.created_at > now()-interval '30 days'$sql$,
    case when exists(select from pg_attribute where attrelid='public.notifications'::regclass
      and attname='equipment_suggestion_id' and not attisdropped)
      then ',b.equipment_suggestion_id' else '' end);
end;
$view$;
revoke all on private.bells_with_repeats from public, anon, authenticated, service_role;

do $patch$
declare
  src text := pg_get_functiondef('public.my_notifications(timestamptz,integer)'::regprocedure);
  anchor text := 'from public.notifications n';
begin
  if array_length(string_to_array(src, anchor), 1) is distinct from 2 then
    raise exception 'Unexpected bell reader';
  end if;
  execute replace(src, anchor, 'from private.bells_with_repeats n');
end;
$patch$;

-- Record the exact same snapshot that generated the email or text.

do $patch$
declare
  fn regprocedure;
  src text;
  anchor text := $old$    select jsonb_agg(jsonb_build_object(
             'kind', x.kind, 'count', x.count, 'actor', x.actor_name, 'place', x.place,
             'detail', x.detail, 'url', x.url, 'at', x.created_at) order by x.created_at desc)
      into told
      from public.my_notifications(null, 100) x
     where x.id = any(due.ids);
    perform set_config('request.jwt.claims', coalesce(claims, ''), true);
    perform set_config('request.jwt.claim.sub', coalesce(claim_sub, ''), true);

    insert into private.notification_emailed as e (notification_id, through)
    select n.id, n.created_at from public.notifications n where n.id = any(due.ids)
    on conflict (notification_id) do update set through = excluded.through;$old$;
begin
  foreach fn in array array['public.notification_emails(text,jsonb)'::regprocedure,
                             'public.notification_texts(text,jsonb)'::regprocedure] loop
    src := pg_get_functiondef(fn);
    if array_length(string_to_array(src, anchor),1) is distinct from 2 then
      raise exception 'Unexpected reminder writer %', fn;
    end if;
    execute replace(src, anchor, $new$    with recorded as (
      insert into private.notification_emailed as e (notification_id, through)
      select n.id,coalesce(b.created_at,n.created_at)
        from public.notifications n left join private.bells_with_repeats b on b.id=n.id
         and exists (select from pg_catalog.pg_proc
           where oid='public.my_notifications(timestamptz,integer)'::regprocedure
             and prosrc like '%from private.bells_with_repeats n%')
       where n.id=any(due.ids) and n.member_id=due.member_id
      on conflict (notification_id) do update set through = greatest(e.through, excluded.through)
    )
    select jsonb_agg(jsonb_build_object(
             'kind', x.kind, 'count', x.count, 'actor', x.actor_name, 'place', x.place,
             'detail', x.detail, 'url', x.url, 'at', x.created_at) order by x.created_at desc)
      into told
      from public.my_notifications(null, 100) x
     where x.id = any(due.ids);
    perform set_config('request.jwt.claims', coalesce(claims, ''), true);
    perform set_config('request.jwt.claim.sub', coalesce(claim_sub, ''), true);$new$);
  end loop;
end;
$patch$;
