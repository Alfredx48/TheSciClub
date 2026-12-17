-- Keep raw unread counts off the realtime roster. A badge counts conversations,
-- not messages. Mutes, blocks, administrator status and membership stay live.
-- Soft removal leaves a tombstone and counts just as it did on the old path.
create table private.chat_unread_facts (
  member_id uuid not null,
  thread_id uuid not null,
  read_through timestamptz not null,
  unread bigint not null check (unread>=0),
  primary key(thread_id,member_id)
);
create index chat_unread_by_member on private.chat_unread_facts(member_id,thread_id)
  where unread>0;
alter table private.chat_unread_facts enable row level security;
revoke all on private.chat_unread_facts from public,anon,authenticated;

-- chat_bump_thread already serializes sends. Lock counter rows in member
-- order as well, including reads that overlap a message correction or purge.
create function private.chat_unread_facts_on_message() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  before_thread uuid;
  before_author uuid;
  before_at timestamptz;
  after_thread uuid;
  after_author uuid;
  after_at timestamptz;
begin
  if tg_op<>'INSERT' then
    before_thread:=old.thread_id; before_author:=old.author_id; before_at:=old.created_at;
  end if;
  if tg_op<>'DELETE' then
    after_thread:=new.thread_id; after_author:=new.author_id; after_at:=new.created_at;
  end if;
  if tg_op<>'INSERT' then
    perform 1 from public.chat_threads where id in (before_thread,after_thread)
      order by id for no key update;
  end if;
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

create function private.chat_unread_facts_on_member() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  joining boolean := tg_op='INSERT';
  remaining bigint;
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
  perform 1 from private.chat_unread_facts f where f.thread_id=new.thread_id
    and f.member_id=new.member_id for update;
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

revoke all on function private.chat_unread_facts_on_member(),
  private.chat_unread_facts_on_message() from public,anon,authenticated;
-- In a DO block because the Supabase CLI applies a file without BEGIN, where a
-- bare LOCK TABLE is refused; the lock still lasts until the file commits.
do $$ begin
  lock table public.chat_messages,public.chat_thread_members in share row exclusive mode;
end $$;
create trigger chat_messages_unread_facts
  after insert or delete or update of thread_id,author_id,created_at on public.chat_messages
  for each row execute function private.chat_unread_facts_on_message();
create trigger chat_thread_members_unread_facts
  after insert or delete on public.chat_thread_members
  for each row execute function private.chat_unread_facts_on_member();
create trigger chat_thread_members_unread_facts_read
  after update of last_read_at,thread_id,member_id on public.chat_thread_members
  for each row when ((old.thread_id,old.member_id,old.last_read_at)
    is distinct from (new.thread_id,new.member_id,new.last_read_at))
  execute function private.chat_unread_facts_on_member();

insert into private.chat_unread_facts(thread_id,member_id,read_through,unread)
select tm.thread_id,tm.member_id,tm.last_read_at,
  (select count(*) from public.chat_messages m where m.thread_id=tm.thread_id
     and m.created_at>tm.last_read_at and m.author_id is distinct from tm.member_id)
  from public.chat_thread_members tm;

create or replace function public.chat_unread_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select m.id, coalesce(m.is_admin, false) as admin
      from public.members m
     where m.id = auth.uid() and m.status = 'active'
  ),
  -- Each list once. Empty lists are '{}', so "<> all" is true for them.
  lists as materialized (
    select
      coalesce((select array_agg(q.thread_id)
                  from public.chat_thread_mutes q
                 where q.member_id = me.id), '{}') as muted,
      -- The direct conversations somebody I blocked is in.
      coalesce((select array_agg(o.thread_id)
                  from public.member_blocks b
                  join public.chat_thread_members o on o.member_id = b.blocked_id
                  join public.chat_threads t on t.id = o.thread_id and t.kind = 'direct'
                 where b.blocker_id = me.id), '{}') as blocked_direct,
      -- Whose messages are hidden from me.
      coalesce((select array_agg(x.member_id) from (
                  select b.blocked_id as member_id
                    from public.member_blocks b
                   where b.blocker_id = me.id
                  union
                  select b.blocker_id
                    from public.member_blocks b
                   where b.blocked_id = me.id and not me.admin
                ) x), '{}') as hidden_authors
      from me
  )
  select count(*)::int
    from me
    cross join lists l
    join private.chat_unread_facts f on f.member_id=me.id and f.unread>0
    join public.chat_thread_members mine on mine.thread_id=f.thread_id and mine.member_id=me.id
   where mine.thread_id <> all (l.muted)
     and not exists (
       select from private.chat_viewing v
        where v.thread_id = mine.thread_id and v.member_id = me.id
          and v.until > clock_timestamp()
     )
     and mine.thread_id <> all (l.blocked_direct)
     -- The counter alone answers unless the viewer has hidden authors.
     -- In that case a single visible unread message is sufficient.
     and (cardinality(l.hidden_authors)=0 or (select true
            from public.chat_messages n
           where n.thread_id = mine.thread_id
             and n.created_at > mine.last_read_at
             and n.author_id is distinct from me.id
             and (n.author_id is null or n.author_id <> all (l.hidden_authors))
           order by n.created_at
           limit 1));
$$;

comment on function public.chat_unread_count() is
  'How many unmuted conversations have unread messages for the signed-in member. See 20261212190000.';

revoke all on function public.chat_unread_count() from public, anon;
grant execute on function public.chat_unread_count() to authenticated;

create or replace function public.chat_my_threads()
returns table(
  id uuid,
  kind text,
  name text,
  event_id uuid,
  created_at timestamptz,
  last_message_at timestamptz,
  member_count bigint,
  other_member_id uuid,
  last_body text,
  last_author_id uuid,
  last_at timestamptz,
  last_removed boolean,
  unread boolean,
  photo_path text,
  last_notice text,
  last_reaction text,
  last_reaction_by uuid,
  last_reaction_to text
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select auth.uid() as id,
           public.is_member() as member,
           private.my_hidden_member_ids() as hidden,
           public.my_blocked_member_ids() as blocked
  ),
  mine as materialized (
    select tm.thread_id, tm.last_read_at, f.unread as pending
      from public.chat_thread_members tm
      left join private.chat_unread_facts f on f.thread_id=tm.thread_id and f.member_id=tm.member_id
      join me on me.member and tm.member_id = me.id
  ),
  roster as (
    select tm.thread_id,
           count(*) as member_count,
           min(tm.member_id::text) filter (where tm.member_id <> me.id)::uuid as other_member_id,
           bool_or(tm.member_id = any(me.blocked)) as has_blocked
      from public.chat_thread_members tm
      join mine on mine.thread_id = tm.thread_id
      cross join me
     group by tm.thread_id
  )
  select
    t.id,
    t.kind,
    t.name,
    t.event_id,
    t.created_at,
    t.last_message_at,
    r.member_count,
    case when t.kind = 'direct' then r.other_member_id end as other_member_id,
    newest.body as last_body,
    newest.author_id as last_author_id,
    newest.created_at as last_at,
    newest.removed_at is not null as last_removed,
    case when mine.pending=0 then false
         when mine.pending>0 and cardinality(me.hidden)=0 then true
         else exists (
      select 1
        from public.chat_messages n
       where n.thread_id = t.id
         and n.created_at > mine.last_read_at
         and n.author_id is distinct from me.id
         and not coalesce(n.author_id = any(me.hidden), false)
    ) end as unread,
    t.photo_path,
    newest.notice as last_notice,
    reacted.emoji as last_reaction,
    reacted.member_id as last_reaction_by,
    reacted.body as last_reaction_to
  from mine
  join public.chat_threads t on t.id = mine.thread_id
  join roster r on r.thread_id = t.id
  cross join me
  left join lateral (
    select g.body, g.author_id, g.created_at, g.removed_at, g.notice
      from public.chat_messages g
     where g.thread_id = t.id
       and not coalesce(g.author_id = any(me.hidden), false)
     order by g.created_at desc, g.id desc
     limit 1
  ) newest on true
  left join lateral (
    select x.emoji, x.member_id, m.body
      from public.chat_message_reactions x
      join public.chat_messages m on m.id = x.target_id
     where x.thread_id = t.id
       and x.emoji is not null
       and x.reacted_at is not null
       and x.reacted_at > newest.created_at
       and m.removed_at is null
       and m.notice is null
       and not coalesce(x.member_id = any(me.hidden), false)
       and not coalesce(m.author_id = any(me.hidden), false)
     order by x.reacted_at desc
     limit 1
  ) reacted on true
  where not (t.kind = 'direct' and coalesce(r.has_blocked, false))
  order by t.last_message_at desc;
$$;
create or replace function public.chat_thread_details(thread uuid)
returns table(
  id uuid,
  kind text,
  name text,
  event_id uuid,
  created_at timestamptz,
  last_message_at timestamptz,
  member_count bigint,
  other_member_id uuid,
  last_body text,
  last_author_id uuid,
  last_at timestamptz,
  last_removed boolean,
  unread boolean,
  photo_path text,
  last_notice text,
  last_reaction text,
  last_reaction_by uuid,
  last_reaction_to text
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select auth.uid() as id,
           public.is_member() as member,
           private.my_hidden_member_ids() as hidden,
           public.my_blocked_member_ids() as blocked
  ),
  mine as materialized (
    select tm.thread_id, tm.last_read_at, f.unread as pending
      from public.chat_thread_members tm
      left join private.chat_unread_facts f on f.thread_id=tm.thread_id and f.member_id=tm.member_id
      join me on me.member and tm.member_id = me.id
     where tm.thread_id = $1
  ),
  roster as (
    select tm.thread_id,
           count(*) as member_count,
           min(tm.member_id::text) filter (where tm.member_id <> me.id)::uuid as other_member_id,
           bool_or(tm.member_id = any(me.blocked)) as has_blocked
      from public.chat_thread_members tm
      join mine on mine.thread_id = tm.thread_id
      cross join me
     group by tm.thread_id
  )
  select
    t.id,
    t.kind,
    t.name,
    t.event_id,
    t.created_at,
    t.last_message_at,
    r.member_count,
    case when t.kind = 'direct' then r.other_member_id end as other_member_id,
    newest.body as last_body,
    newest.author_id as last_author_id,
    newest.created_at as last_at,
    newest.removed_at is not null as last_removed,
    case when mine.pending=0 then false
         when mine.pending>0 and cardinality(me.hidden)=0 then true
         else exists (
      select 1
        from public.chat_messages n
       where n.thread_id = t.id
         and n.created_at > mine.last_read_at
         and n.author_id is distinct from me.id
         and not coalesce(n.author_id = any(me.hidden), false)
    ) end as unread,
    t.photo_path,
    newest.notice as last_notice,
    reacted.emoji as last_reaction,
    reacted.member_id as last_reaction_by,
    reacted.body as last_reaction_to
  from mine
  join public.chat_threads t on t.id = mine.thread_id
  join roster r on r.thread_id = t.id
  cross join me
  left join lateral (
    select g.body, g.author_id, g.created_at, g.removed_at, g.notice
      from public.chat_messages g
     where g.thread_id = t.id
       and not coalesce(g.author_id = any(me.hidden), false)
     order by g.created_at desc, g.id desc
     limit 1
  ) newest on true
  left join lateral (
    select x.emoji, x.member_id, m.body
      from public.chat_message_reactions x
      join public.chat_messages m on m.id = x.target_id
     where x.thread_id = t.id
       and x.emoji is not null
       and x.reacted_at is not null
       and x.reacted_at > newest.created_at
       and m.removed_at is null
       and m.notice is null
       and not coalesce(x.member_id = any(me.hidden), false)
       and not coalesce(m.author_id = any(me.hidden), false)
     order by x.reacted_at desc
     limit 1
  ) reacted on true
  where not (t.kind = 'direct' and coalesce(r.has_blocked, false));
$$;

notify pgrst, 'reload schema';
