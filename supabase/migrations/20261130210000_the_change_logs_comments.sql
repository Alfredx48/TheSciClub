-- ============================================================================
-- The change log's comments
-- ============================================================================
-- The owner, 2026-11-30: "I also want to have the ability to add comments. Comments should
-- ping the author on theSCIclub in a chat with a link to the comment on admin."
--
-- An administrator writes a comment under a change in the admin site's change log
-- (admin/change-log.tsx, admin/change-comments.tsx). Every administrator reads them. Whoever
-- made the change is told in a direct chat on the club, from the one who commented, with the
-- comment's first words and a link to it on admin.thesciclub.com; so is every administrator who
-- commented on that change before, so an answer reaches the one who asked.
--
-- A change is known by its key (the first twelve hex digits of the SHA-1 of its commit's
-- first line, admin/changes.mjs), the same on tests and on main, so a comment follows its
-- change from one to the other. Nothing here knows about git: the admin site says the
-- change's title and who made it ("Wojtek", "Alfred"), and that name is looked for among the
-- club's administrators by first name. Nobody found, or two, and nobody is told for it: the
-- comment still stands, and the answer says who was told.
--
-- public.change_log_comments holds them. Nobody reads or writes it directly (row level
-- security with no policy); three functions for administrators do:
--   admin_change_log_comments()                              every comment, oldest first
--   admin_comment_on_change(change, words, title, made_by)   write one, and tell
--   admin_delete_change_comment(comment)                     take back one's own
--
-- The chat message is sent by chat_open_direct and an insert into chat_messages as the
-- commenter, so the club's own rules decide it (blocked pairs, the speed limit) and its own
-- triggers notify. A message refused does not undo the comment.
--
-- Used by the admin site only. Additive: the shipped apps never ask for it.
--
-- Probe: supabase/tests/change-log-comments.sql.
-- Undo: supabase/undo/20261130210000.sql.
-- ============================================================================

create table public.change_log_comments (
  id uuid primary key default gen_random_uuid(),
  change_key text not null check (change_key ~ '^[0-9a-f]{12}$'),
  author_id uuid references public.members (id) on delete set null,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  -- clock_timestamp(), as chat_messages: two in one transaction keep their order.
  created_at timestamptz not null default clock_timestamp()
);

create index change_log_comments_by_change
  on public.change_log_comments (change_key, created_at);

comment on table public.change_log_comments is
  'Administrators'' comments under a change in the admin site''s change log, by the change''s key. Read and written only through admin_change_log_comments, admin_comment_on_change and admin_delete_change_comment.';

alter table public.change_log_comments enable row level security;
revoke all on table public.change_log_comments from public, anon, authenticated;

create function public.admin_change_log_comments()
returns table (
  id uuid,
  change_key text,
  author text,
  mine boolean,
  body text,
  created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only administrators read the change log''s comments.' using errcode = '42501';
  end if;

  return query
    select c.id, c.change_key, m.display_name::text,
           c.author_id is not distinct from (select auth.uid()), c.body, c.created_at
      from public.change_log_comments c
      left join public.members m on m.id = c.author_id
     order by c.created_at, c.id;
end;
$$;

comment on function public.admin_change_log_comments() is
  'For administrators: every comment in the change log, oldest first, with who wrote it and whether the reader did.';

create function public.admin_comment_on_change(
  change text,
  words text,
  title text,
  made_by text
)
returns table (id uuid, created_at timestamptz, told text[])
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  said text := btrim(coalesce(words, ''));
  about text := btrim(regexp_replace(coalesce(title, ''), '\s+', ' ', 'g'));
  new_id uuid;
  new_at timestamptz;
  heard text[] := '{}';
  to_tell record;
  thread uuid;
  message text;
begin
  if not public.is_admin() then
    raise exception 'Only administrators comment on a change.' using errcode = '42501';
  end if;
  if change is null or change !~ '^[0-9a-f]{12}$' then
    raise exception 'That is not a change''s key.' using errcode = '22023';
  end if;
  if char_length(said) not between 1 and 2000 then
    raise exception 'A comment needs some words, and at most 2,000 characters.' using errcode = '22023';
  end if;

  insert into public.change_log_comments (change_key, author_id, body)
  values (change, me, said)
  returning change_log_comments.id, change_log_comments.created_at into new_id, new_at;

  message :=
    'Comment on a change in the change log'
    || case when about = '' then '' else ': “' || left(about, 140)
         || case when char_length(about) > 140 then '…' else '' end || '”' end
    || E'\n\n' || left(said, 600) || case when char_length(said) > 600 then '…' else '' end
    || E'\n\n' || 'https://admin.thesciclub.com/?view=changes&change=' || change
    || '&comment=' || new_id::text;

  -- Whoever made the change, if exactly one administrator goes by that first name; and
  -- every administrator who commented on it before. Never the one writing.
  for to_tell in
    with made as (
      select m.id
        from public.members m
       where m.is_admin and m.status = 'active'
         and btrim(coalesce(made_by, '')) <> ''
         and lower(split_part(btrim(m.display_name::text), ' ', 1)) = lower(btrim(made_by))
    ),
    people as (
      select made.id from made where (select count(*) from made) = 1
      union
      select c.author_id
        from public.change_log_comments c
        join public.members m on m.id = c.author_id
       where c.change_key = change and m.is_admin and m.status = 'active'
    )
    select m.id, m.display_name::text as name
      from people
      join public.members m on m.id = people.id
     where people.id <> me
     order by m.display_name
  loop
    -- Each in a block of its own: one refused (a blocked pair, the speed limit) leaves the
    -- comment and the others standing.
    begin
      thread := public.chat_open_direct(to_tell.id);
      insert into public.chat_messages (thread_id, author_id, body)
      values (thread, me, message);
      heard := heard || to_tell.name;
    exception when others then
      null;
    end;
  end loop;

  return query select new_id, new_at, heard;
end;
$$;

comment on function public.admin_comment_on_change(text, text, text, text) is
  'For administrators: comment on a change in the change log. Whoever made the change and whoever commented on it before are told in a direct chat, with a link to the comment; the answer says who was.';

create function public.admin_delete_change_comment(comment uuid)
returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only administrators take back a comment.' using errcode = '42501';
  end if;

  delete from public.change_log_comments c
   where c.id = comment and c.author_id = (select auth.uid());
  if not found then
    raise exception 'That is not a comment of yours.' using errcode = '42501';
  end if;
end;
$$;

comment on function public.admin_delete_change_comment(uuid) is
  'For administrators: take back one''s own comment in the change log. The chat message that told of it stays.';

revoke all on function public.admin_change_log_comments() from public, anon;
revoke all on function public.admin_comment_on_change(text, text, text, text) from public, anon;
revoke all on function public.admin_delete_change_comment(uuid) from public, anon;
grant execute on function public.admin_change_log_comments() to authenticated;
grant execute on function public.admin_comment_on_change(text, text, text, text) to authenticated;
grant execute on function public.admin_delete_change_comment(uuid) to authenticated;
