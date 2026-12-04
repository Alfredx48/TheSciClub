-- ============================================================================
-- Pictures in a change's comments
-- ============================================================================
-- The owner, 2026-12-04: "add a photo button on the comments and allow pasting photos into the
-- text box in the discussion section. We might want to add screenshots."
--
-- A comment in the admin site's change log (change_log_comments, 20261130210000) can carry up
-- to six pictures, chosen or pasted, kept in a bucket of their own, change-comments, as
-- <a uuid>.<ext> at its top. Only administrators read, add or delete its files: comments are
-- theirs alone. The comment names its pictures in a new column, photos; one may be only a
-- picture, with no words.
--
-- admin_comment_on_change_with_pictures(change, words, title, made_by, pictures) writes one;
-- admin_comment_on_change(change, words, title, made_by), which the admin site live now calls,
-- keeps its signature and writes one without pictures through it. The chat message that tells
-- of a comment says how many pictures it has; the pictures stay on the admin site.
-- admin_change_log_comments() also returns each comment's photos (dropped and made again: its
-- columns change). A comment taken back leaves its files; the admin site deletes them.
--
-- Used by the admin site only. Additive: the shipped apps never ask for any of it.
--
-- Undo: supabase/undo/20261204230000.sql.
-- ============================================================================

-- ----------------------------------------------------------------- the bucket
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'change-comments', 'change-comments', false, 5242880,
  array['image/webp', 'image/jpeg', 'image/png', 'image/gif']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy "administrators read the change log's comment pictures"
  on storage.objects for select to authenticated
  using (bucket_id = 'change-comments' and public.is_admin());

create policy "administrators add the change log's comment pictures"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'change-comments' and public.is_admin());

create policy "administrators delete the change log's comment pictures"
  on storage.objects for delete to authenticated
  using (bucket_id = 'change-comments' and public.is_admin());

-- ----------------------------------------------------------------- the column
alter table public.change_log_comments
  add column photos text[] not null default '{}';

comment on column public.change_log_comments.photos is
  'The comment''s pictures, by path in the change-comments bucket, in the order they were added. At most six.';

alter table public.change_log_comments drop constraint change_log_comments_body_check;
alter table public.change_log_comments
  add constraint change_log_comments_body_check check (
    char_length(btrim(body)) <= 2000
    and (char_length(btrim(body)) >= 1 or cardinality(photos) > 0)
  );
alter table public.change_log_comments
  add constraint change_log_comments_photos_check check (cardinality(photos) <= 6);

-- ----------------------------------------------------------------- reading
drop function public.admin_change_log_comments();
create function public.admin_change_log_comments()
returns table (
  id uuid,
  change_key text,
  author text,
  mine boolean,
  body text,
  created_at timestamptz,
  photos text[]
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only administrators read the change log''s comments.' using errcode = '42501';
  end if;

  return query
    select c.id, c.change_key, m.display_name::text,
           c.author_id is not distinct from (select auth.uid()), c.body, c.created_at, c.photos
      from public.change_log_comments c
      left join public.members m on m.id = c.author_id
     order by c.created_at, c.id;
end;
$$;

comment on function public.admin_change_log_comments() is
  'For administrators: every comment in the change log, oldest first, with who wrote it, whether the reader did, and its pictures.';

-- ----------------------------------------------------------------- writing
create function public.admin_comment_on_change_with_pictures(
  change text,
  words text,
  title text,
  made_by text,
  pictures text[]
)
returns table (id uuid, created_at timestamptz, told text[])
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  said text := btrim(coalesce(words, ''));
  about text := btrim(regexp_replace(coalesce(title, ''), '\s+', ' ', 'g'));
  shown text[] := coalesce(pictures, '{}');
  picture text;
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
  if cardinality(shown) > 6 then
    raise exception 'A comment can have up to 6 pictures.' using errcode = '22023';
  end if;
  if char_length(said) > 2000 or (said = '' and cardinality(shown) = 0) then
    raise exception 'A comment needs some words or a picture, and at most 2,000 characters.' using errcode = '22023';
  end if;
  foreach picture in array shown loop
    if picture !~ '^[0-9a-f-]{36}\.(webp|jpg|jpeg|png|gif)$' then
      raise exception 'That is not a comment''s picture.' using errcode = '22023';
    end if;
    if not exists (
      select 1 from storage.objects o where o.bucket_id = 'change-comments' and o.name = picture
    ) then
      raise exception 'That picture was not uploaded.' using errcode = 'P0002';
    end if;
  end loop;

  insert into public.change_log_comments (change_key, author_id, body, photos)
  values (change, me, said, shown)
  returning change_log_comments.id, change_log_comments.created_at into new_id, new_at;

  message :=
    'Comment on a change in the change log'
    || case when about = '' then '' else ': “' || left(about, 140)
         || case when char_length(about) > 140 then '…' else '' end || '”' end
    || case when said = '' then '' else
         E'\n\n' || left(said, 600) || case when char_length(said) > 600 then '…' else '' end end
    || case cardinality(shown)
         when 0 then ''
         when 1 then E'\n\n' || 'With a picture.'
         else E'\n\n' || 'With ' || cardinality(shown)::text || ' pictures.' end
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

comment on function public.admin_comment_on_change_with_pictures(text, text, text, text, text[]) is
  'For administrators: comment on a change in the change log, with up to six pictures from the change-comments bucket. Whoever made the change and whoever commented on it before are told in a direct chat, with a link to the comment; the answer says who was.';

create or replace function public.admin_comment_on_change(
  change text,
  words text,
  title text,
  made_by text
)
returns table (id uuid, created_at timestamptz, told text[])
language sql volatile security definer set search_path = '' as $$
  select * from public.admin_comment_on_change_with_pictures(change, words, title, made_by, '{}');
$$;

revoke all on function public.admin_change_log_comments() from public, anon;
revoke all on function public.admin_comment_on_change_with_pictures(text, text, text, text, text[])
  from public, anon;
grant execute on function public.admin_change_log_comments() to authenticated;
grant execute on function public.admin_comment_on_change_with_pictures(text, text, text, text, text[])
  to authenticated;
