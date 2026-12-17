create or replace function private.chat_unread_facts_on_message() returns trigger
language plpgsql security definer set search_path='' set plan_cache_mode=force_generic_plan as $$
declare
  before_thread uuid;
  before_author uuid;
  before_at timestamptz;
  after_thread uuid;
  after_author uuid;
  after_at timestamptz;
begin
  -- chat_messages_bump_thread already holds this thread's row until commit.
  -- Update every recipient once, including those already read through this
  -- timestamp. Locking those rows still orders a simultaneous read rewind.
  if tg_op='INSERT' then
    update private.chat_unread_facts f
       set unread=f.unread + case when new.created_at>f.read_through then 1 else 0 end
     where f.thread_id=new.thread_id and f.member_id is distinct from new.author_id;
    return null;
  end if;
  before_thread:=old.thread_id; before_author:=old.author_id; before_at:=old.created_at;
  if tg_op<>'DELETE' then
    after_thread:=new.thread_id; after_author:=new.author_id; after_at:=new.created_at;
  end if;
  perform 1 from public.chat_threads where id in (before_thread,after_thread)
    order by id for no key update;
  with changes as materialized (
    select f.thread_id,f.member_id,
      (case when f.thread_id=after_thread and after_at>f.read_through
             and f.member_id is distinct from after_author then 1 else 0 end)
      - (case when f.thread_id=before_thread and before_at>f.read_through
             and f.member_id is distinct from before_author then 1 else 0 end) as delta
    from private.chat_unread_facts f
    where f.thread_id in (before_thread,after_thread)
      and ((before_thread is not null and f.member_id is distinct from before_author)
        or (after_thread is not null and f.member_id is distinct from after_author))
    order by f.thread_id,f.member_id for update
  )
  update private.chat_unread_facts f set unread=f.unread+c.delta
    from changes c where f.thread_id=c.thread_id and f.member_id=c.member_id and c.delta<>0;
  return null;
end $$;

create or replace function private.chat_unread_facts_on_member() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  joining boolean := tg_op='INSERT';
  remaining bigint;
  previous_read timestamptz;
begin
  if tg_op='UPDATE' then
    joining:=(old.thread_id,old.member_id) is distinct from (new.thread_id,new.member_id);
  end if;
  if joining then
    -- Order a join relative to chat_bump_thread. Ordinary read receipts
    -- only take their own counter lock.
    perform 1 from public.chat_threads where id=new.thread_id for no key update;
  end if;
  if tg_op='DELETE' or (tg_op='UPDATE' and joining) then
    delete from private.chat_unread_facts where thread_id=old.thread_id and member_id=old.member_id;
    if tg_op='DELETE' then return null; end if;
  end if;
  select f.unread,f.read_through into remaining,previous_read
    from private.chat_unread_facts f where f.thread_id=new.thread_id
    and f.member_id=new.member_id for no key update;
  -- After locking, an empty suffix stays empty when the watermark advances.
  if found and not joining and remaining=0 and new.last_read_at>=previous_read then
    update private.chat_unread_facts set read_through=new.last_read_at
      where thread_id=new.thread_id and member_id=new.member_id;
    return null;
  end if;
  -- Separate statement after locking so a waiting receipt sees a committed
  -- send. Usually this is an empty suffix of the thread/time index.
  select count(*) into remaining from public.chat_messages m
   where m.thread_id=new.thread_id and m.created_at>new.last_read_at
     and m.author_id is distinct from new.member_id;
  insert into private.chat_unread_facts(thread_id,member_id,read_through,unread)
    values(new.thread_id,new.member_id,new.last_read_at,remaining)
  on conflict(thread_id,member_id) do update
    set read_through=excluded.read_through,unread=excluded.unread;
  return null;
end $$;
