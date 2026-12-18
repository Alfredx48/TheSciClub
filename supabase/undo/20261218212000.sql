-- Drain before dropping the queue. Apply in a single transaction.
do $$
begin
  lock table public.chat_messages in share row exclusive mode;
  perform pg_advisory_xact_lock(672021, 1);
  while exists (select from private.group_bell_jobs) loop
    if private.drain_group_bells() < 1 then
      raise exception 'Busy notification rows. Retry the rollback when quiet.';
    end if;
  end loop;
  perform cron.unschedule('drain-group-bells');
end;
$$;
do $patch$
declare
  src text := pg_get_functiondef('public.notifications_record(text,jsonb)'::regprocedure);
  anchor text := $a$  if p_event = 'message' then
    if private.queue_repeat_bells(key_id) then
      return;
    end if;
    with up as ($a$;
begin
  if array_length(string_to_array(src, anchor), 1) is distinct from 2 then
    raise exception 'Unexpected message notification writer';
  end if;
  execute replace(src, anchor, $b$  if p_event = 'message' then
    with up as ($b$);
end;
$patch$;

do $patch$
declare
  src text := pg_get_functiondef('public.my_notifications(timestamptz,integer)'::regprocedure);
  anchor text := 'from private.bells_with_repeats n';
begin
  if array_length(string_to_array(src, anchor), 1) is distinct from 2 then
    if position('from public.notifications n' in src)>0 and position('bells_with_repeats' in src)=0 then return; end if;
    raise exception 'Unexpected bell reader';
  end if;
  execute replace(src, anchor, 'from public.notifications n');
end;
$patch$;

do $patch$
declare
  fn regprocedure;
  src text;
  anchor text := $old$    with recorded as (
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
    perform set_config('request.jwt.claim.sub', coalesce(claim_sub, ''), true);$old$;
begin
  foreach fn in array array['public.notification_emails(text,jsonb)'::regprocedure,
                             'public.notification_texts(text,jsonb)'::regprocedure] loop
    src := pg_get_functiondef(fn);
    if array_length(string_to_array(src, anchor),1) is distinct from 2 then
      raise exception 'Unexpected reminder writer %', fn;
    end if;
    execute replace(src, anchor, $new$    select jsonb_agg(jsonb_build_object(
             'kind', x.kind, 'count', x.count, 'actor', x.actor_name, 'place', x.place,
             'detail', x.detail, 'url', x.url, 'at', x.created_at) order by x.created_at desc)
      into told
      from public.my_notifications(null, 100) x
     where x.id = any(due.ids);
    perform set_config('request.jwt.claims', coalesce(claims, ''), true);
    perform set_config('request.jwt.claim.sub', coalesce(claim_sub, ''), true);

    insert into private.notification_emailed as e (notification_id, through)
    select n.id, n.created_at from public.notifications n where n.id = any(due.ids)
    on conflict (notification_id) do update set through = excluded.through;$new$);
  end loop;
end;
$patch$;
drop view private.bells_with_repeats;
drop function private.queue_repeat_bells(uuid);
drop function private.drain_group_bells();
drop table private.group_bell_jobs;
alter table private.chat_delivery_config drop column defer_repeats;
