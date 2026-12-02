-- ============================================================================
-- A comment's chat message links to the comment in so many words
-- ============================================================================
-- The owner, 2026-12-02: "Comments from the admin site should provide a link that takes the
-- user back to the comment inside the admin site."
--
-- The message that tells of a comment in the change log (20261130210000) ended in
--   https://admin.thesciclub.com/?view=changes&change=<key>&comment=<id>
-- The club shortens a long address to its site and path when it draws one in a chat, so what
-- was read was "admin.thesciclub.com": a link to the admin site, by the look of it, not to
-- the comment. It now ends in
--   Read and answer it on the admin site: https://admin.thesciclub.com/comment/<id, first 8>
-- which is short enough to be shown whole, and reads as what it is. Eight of the id's
-- characters name a comment among the few there are; the admin site finds it by them
-- (admin/site.tsx ToTheComment, admin/change-log.tsx), and still reads the old address, for
-- the messages already sent.
--
-- Only the message's last line changes: who is told, and everything else, is as it was.
--
-- Used by the admin site only. The shipped apps never ask for it.
--
-- Probe: supabase/tests/change-log-comments.sql.
-- Undo: supabase/undo/20261202210000.sql.
-- ============================================================================

create or replace function public.admin_comment_on_change(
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
    || E'\n\n' || 'Read and answer it on the admin site: https://admin.thesciclub.com/comment/'
    || left(new_id::text, 8);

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
