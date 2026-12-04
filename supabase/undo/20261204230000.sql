-- Undo 20261204230000: pictures in a change's comments. Comments that were only a picture
-- are deleted first (the old rule wants words); the bucket and its files are left, unread by
-- anything, for an administrator to empty from the dashboard if wanted.
drop policy if exists "administrators read the change log's comment pictures" on storage.objects;
drop policy if exists "administrators add the change log's comment pictures" on storage.objects;
drop policy if exists "administrators delete the change log's comment pictures" on storage.objects;

-- The four-argument function back to its own body (20261202210000), before the one it calls goes.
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

drop function if exists public.admin_comment_on_change_with_pictures(text, text, text, text, text[]);

drop function if exists public.admin_change_log_comments();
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
revoke all on function public.admin_change_log_comments() from public, anon;
grant execute on function public.admin_change_log_comments() to authenticated;

delete from public.change_log_comments where btrim(body) = '';
alter table public.change_log_comments drop constraint if exists change_log_comments_photos_check;
alter table public.change_log_comments drop constraint if exists change_log_comments_body_check;
alter table public.change_log_comments
  add constraint change_log_comments_body_check check (char_length(btrim(body)) between 1 and 2000);
alter table public.change_log_comments drop column if exists photos;
