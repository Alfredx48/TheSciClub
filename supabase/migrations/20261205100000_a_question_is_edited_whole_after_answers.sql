-- ============================================================================
-- A question is edited whole: its title, and after answers too
-- ============================================================================
-- 2026-12-05: "There is no way to edit a question after it was asked. Can we let
-- the user modify the question?" Two things stopped it:
--
--   * A topic asked with details was edited on its post alone. Its title, the
--     question itself, could never change (chat_edit_topic_title refused any
--     topic but one posted with only its title).
--   * Once anybody else had replied, its asker could only add words after the
--     ones there (20261029260000).
--
-- Now whoever started a topic changes its title whatever its post holds, and
-- edits the topic's opening post any way even after replies. Every earlier
-- version stays readable, as before (20261029240000); a changed title is kept
-- with them, in chat_edits' new column, title. A reply that has been answered
-- is still only added to, and an answered post still cannot be taken back by
-- its author: only the question opens up.
--
-- Additive: one nullable column; chat_edit_topic_title keeps its signature and
-- refuses less. An app that does not know the column never asks for it.
--
-- Undo: supabase/undo/20261205100000.sql.
-- ============================================================================

-- ------------------------------------------------------- chat_edits.title
alter table public.chat_edits add column if not exists title text;

comment on column public.chat_edits.title is
  'For a topic''s opening post: the topic''s title before this edit changed it. Null when the edit left the title as it was, or the title was the post''s words (a topic posted with only its title).';

-- ------------------------------------------------------- answered posts
-- As 20261029260000, but a topic's opening post is edited any way after
-- replies. Taking an answered post back is refused as before.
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
  -- The opening post, the earliest in its topic: the question, edited whole.
  if not exists (
    select 1 from public.chat_posts e
     where e.topic_id = old.topic_id
       and (e.created_at, e.id) < (old.created_at, old.id)
  ) then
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

-- ------------------------------------------------------- the title
-- As 20261120100000, for any topic whose opening post stands. A topic posted
-- with only its title changes its post with it, as before; one with details
-- keeps its post's words, and the old title goes to chat_edits.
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
  if not found or opening.removed_at is not null then
    raise exception 'This post is not there any more.' using errcode = 'P0002';
  end if;

  if cardinality(opening.attachments) = 0 and btrim(opening.body) = btrim(t.title) then
    -- The post repeats the title; editing it keeps the old words in chat_edits.
    insert into public.chat_edits (post_id, body, attachments, edited_by)
    values (opening.id, opening.body, opening.attachments,
            case when opening.anonymous then null else auth.uid() end);
    update public.chat_posts set body = clean, edited_at = clock_timestamp() where id = opening.id;
  else
    -- The post's words stay; the version before carries the old title.
    insert into public.chat_edits (post_id, body, attachments, edited_by, title)
    values (opening.id, opening.body, opening.attachments,
            case when opening.anonymous then null else auth.uid() end, t.title);
    update public.chat_posts set edited_at = clock_timestamp() where id = opening.id;
  end if;
  update public.chat_topics set title = clean where id = t.id;
end;
$$;

comment on function public.chat_edit_topic_title(uuid, text) is
  'Whoever started a topic changes its title, 1 to 140 characters, while its opening post stands and the room is open. A topic posted with only its title changes its post with it; otherwise the old title goes to chat_edits with the post as it was.';

revoke all on function public.chat_edit_topic_title(uuid, text) from public, anon;
grant execute on function public.chat_edit_topic_title(uuid, text) to authenticated;
