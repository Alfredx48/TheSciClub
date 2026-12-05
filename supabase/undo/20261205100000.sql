-- Undo 20261205100000_a_question_is_edited_whole_after_answers.sql.
-- Puts back the answered-post trigger of 20261029260000 and chat_edit_topic_title of
-- 20261120100000, then drops chat_edits.title (the old titles it held go with it).

create or replace function private.chat_post_keeps_answered_words()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.removed_at is not null and old.removed_at is null then
    if not public.is_admin() and private.chat_post_is_answered(old) then
      raise exception 'Someone has replied, so this post stays. You can add to it.'
        using errcode = '22023';
    end if;
    return new;
  end if;
  if new.removed_at is not null
     or (new.body is not distinct from old.body and new.attachments is not distinct from old.attachments) then
    return new;
  end if;
  if not private.chat_post_is_answered(old) then
    return new;
  end if;
  if left(new.body, char_length(old.body)) is distinct from old.body
     or new.attachments[1:cardinality(old.attachments)] is distinct from old.attachments then
    raise exception 'Someone has replied, so you can add to this post but not change what it says.'
      using errcode = '22023';
  end if;
  return new;
end;
$$;

create or replace function public.chat_edit_topic_title(topic uuid, new_title text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.chat_topics;
  opening public.chat_posts;
  clean text := btrim(coalesce(new_title, ''));
begin
  if not public.is_active_member() then
    raise exception 'Only an active member can edit a topic.' using errcode = '42501';
  end if;
  select * into t from public.chat_topics x where x.id = topic for update;
  if not found or not public.chat_room_is_readable(t.room_id) then
    raise exception 'There is no such topic.' using errcode = 'P0002';
  end if;
  if private.chat_topic_starter(t.id) is distinct from auth.uid() then
    raise exception 'You can only edit your own topic.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.chat_rooms r where r.id = t.room_id and r.opened_at is not null) then
    raise exception 'This room is closed.' using errcode = '42501';
  end if;
  if char_length(clean) < 1 or char_length(clean) > 140 then
    raise exception 'A title is 1 to 140 characters.' using errcode = '22023';
  end if;
  if clean = btrim(t.title) then
    raise exception 'Nothing changed.' using errcode = '22023';
  end if;

  select * into opening from public.chat_posts p
   where p.topic_id = t.id
   order by p.created_at, p.id
   limit 1;
  if not found or opening.removed_at is not null
     or cardinality(opening.attachments) > 0 or btrim(opening.body) <> btrim(t.title) then
    raise exception 'This topic''s words are edited on its post.' using errcode = '22023';
  end if;

  -- The post repeats the title; editing it keeps the old words in chat_edits
  -- and answers to chat_post_keeps_answered_words like any edit.
  insert into public.chat_edits (post_id, body, attachments, edited_by)
  values (opening.id, opening.body, opening.attachments,
          case when opening.anonymous then null else auth.uid() end);
  update public.chat_posts set body = clean, edited_at = clock_timestamp() where id = opening.id;
  update public.chat_topics set title = clean where id = t.id;
end;
$$;

comment on function public.chat_edit_topic_title(uuid, text) is
  'The starter edits a topic posted with only its title: the title and the post repeating it, together. See 20261029260000.';

alter table public.chat_edits drop column if exists title;
