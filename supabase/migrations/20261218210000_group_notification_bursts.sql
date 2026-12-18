-- An unseen group notification already lights the badge. Keep the bell row,
-- counts, push decision and per-member message broadcasts intact. Suppress
-- only repeated badge signals in a burst. Wake again after a gap or every
-- tenth message so a missed recount can heal even during a long burst.
create or replace function private.live_update_notifications_update()
returns trigger
language plpgsql
security definer
set search_path = ''
set plan_cache_mode = force_generic_plan
as $$
begin
  if not exists (select 1 from new_rows) then
    return null;
  end if;

  begin
    with picked as (
      select distinct on (m.id)
             m.id as recipient_id,
             n.id as row_id,
             n.kind,
             n.member_id
        from new_rows n
        join old_rows o on o.id = n.id
        join public.members m on m.id = n.member_id and m.status = 'active'
        left join public.chat_topics t on t.id = n.topic_id
        left join public.chat_rooms rm on rm.id = t.room_id
       where (
           n.count is distinct from o.count
           or n.seen_at is distinct from o.seen_at
           or n.read_at is distinct from o.read_at
           or n.created_at is distinct from o.created_at
           or n.detail is distinct from o.detail
           or n.actor_id is distinct from o.actor_id
         )
         and (
           n.kind = 'group' and o.kind = 'group'
           and n.member_id = o.member_id and n.thread_id = o.thread_id
           and n.topic_id is null and o.topic_id is null
           and n.detail is not distinct from o.detail
           and n.seen_at is null and o.seen_at is null
           and n.read_at is null and o.read_at is null
           and n.count::bigint = o.count::bigint + 1 and n.count % 10 <> 0
           and o.created_at >= now() - interval '30 seconds'
           and n.created_at between o.created_at and o.created_at + interval '30 seconds'
           and (o.actor_id is not distinct from n.actor_id
                or private.live_member_sees_actor(m.id, m.is_admin, o.actor_id))
         ) is not true
         and private.live_member_sees_actor(m.id, m.is_admin, n.actor_id)
         and not (n.kind in ('report', 'blocks_weekly') and not m.is_admin)
         and (
           t.id is null
           or (
             (rm.opened_at is not null or m.is_admin)
             and private.live_member_sees_actor(m.id, m.is_admin, t.author_id)
           )
         )
       order by m.id, n.created_at desc, n.id desc
    ),
    prepared as (
      select p.*, gen_random_uuid() as gen_id
        from picked p
    )
    insert into realtime.messages (id, payload, event, topic, private, extension)
    select p.gen_id,
           jsonb_build_object(
             'id', p.gen_id,
             'op', 'UPDATE',
             'k', 'row',
             'table', 'notifications',
             'record', jsonb_build_object(
               'id', p.row_id,
               'kind', p.kind,
               'member_id', p.member_id
             )
           ),
           'notification',
           'member:' || p.recipient_id::text,
           true,
           'broadcast'
      from prepared p;
  exception when others then
    raise warning 'WarnSendingBroadcastMessage: %', sqlerrm;
  end;

  return null;
end;
$$;

revoke all on function private.live_update_notifications_update() from public, anon, authenticated;
