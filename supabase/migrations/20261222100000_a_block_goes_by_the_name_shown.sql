-- ============================================================================
-- A block goes by the name shown
-- ============================================================================
-- An anonymous topic, post or review shows nobody's name, so a block does not
-- apply to it: it stays where it was, and its notifications come as anybody's
-- would (the owner, 2026-12-22). Named posts, messages, likes and reactions
-- are hidden across a block as before.
--
-- Every reader of rooms and Home asks the first two functions, so they are
-- changed once, here, and no reader asks anything more than it did. The rest
-- are changed in place, by the exact words they had: one that is not as this
-- migration knows it stops the migration.
-- ============================================================================

create or replace function private.my_hidden_anonymous_topic_ids()
returns uuid[]
language sql
stable security definer
set search_path = ''
as $$
  select '{}'::uuid[];
$$;

create or replace function private.my_hidden_anonymous_post_ids()
returns uuid[]
language sql
stable security definer
set search_path = ''
as $$
  select '{}'::uuid[];
$$;

create function pg_temp.reword(fn regprocedure, was text, now_is text, times integer)
returns void
language plpgsql
as $$
declare
  body text := pg_get_functiondef(fn);
  found integer := (length(body) - length(replace(body, was, ''))) / length(was);
begin
  if found <> times then
    raise exception '% has % of "%", not %', fn, found, was, times;
  end if;
  execute replace(body, was, now_is);
end;
$$;

-- Live updates: a new anonymous post, and a reaction to one.
select pg_temp.reword('private.live_update_send()',
$w$    v_actor := coalesce(
      new.author_id,
      (select a.member_id from private.chat_anonymous_posts a where a.post_id = new.id)
    );
$w$, $w$    v_actor := new.author_id;
$w$, 1);
select pg_temp.reword('private.live_update_send()',
$w$    v_actor := coalesce(
      v_post_author,
      (select a.member_id from private.chat_anonymous_posts a where a.post_id = new.target_id)
    );
$w$, $w$    v_actor := v_post_author;
$w$, 1);

-- The bell: a reply, then everything else.
select pg_temp.reword('public.notifications_record(text, jsonb)',
  'p.author_id as shown_id,', 'p.author_id as shown_id, tp.author_id as shown_starter_id,', 1);
select pg_temp.reword('public.notifications_record(text, jsonb)',
$w$ in (
              p.author_id,
              p.starter_id
            )$w$, $w$ in (
              p.shown_id,
              p.shown_starter_id
            )$w$, 1);
select pg_temp.reword('public.notifications_record(text, jsonb)',
$w$          private.chat_post_writer(owed.post_id),
          private.chat_topic_starter(owed.topic_id)
$w$, $w$          (select q.author_id from public.chat_posts q where q.id = owed.post_id),
          (select q.author_id from public.chat_topics q where q.id = owed.topic_id)
$w$, 1);

-- Pushes: a reply, a like, a reaction and a mention.
select pg_temp.reword('private.push_owed_every(text, text, jsonb)',
  'coalesce(tp.author_id, private.chat_topic_starter(tp.id)) as starter_id,',
  'coalesce(tp.author_id, private.chat_topic_starter(tp.id)) as starter_id, tp.author_id as shown_starter_id, p.author_id as shown_id,', 3);
select pg_temp.reword('private.push_owed_every(text, text, jsonb)',
$w$            where (b.blocker_id = r.id and b.blocked_id in (p.author_id, p.starter_id))
               or (b.blocker_id in (p.author_id, p.starter_id) and$w$,
$w$            where (b.blocker_id = r.id and b.blocked_id in (p.shown_id, p.shown_starter_id))
               or (b.blocker_id in (p.shown_id, p.shown_starter_id) and$w$, 1);
select pg_temp.reword('private.push_owed_every(text, text, jsonb)',
  'private.chat_topic_starter(l.topic_id)',
  '(select q.author_id from public.chat_topics q where q.id = l.topic_id)', 1);
select pg_temp.reword('private.push_owed_every(text, text, jsonb)',
  'b.blocked_id in (l.reactor_id, l.starter_id)', 'b.blocked_id in (l.reactor_id, l.shown_starter_id)', 1);
select pg_temp.reword('private.push_owed_every(text, text, jsonb)',
$w$            where (b.blocker_id = r.id and b.blocked_id in (l.author_id, l.starter_id))
               or (b.blocker_id = l.author_id and$w$,
$w$            where (b.blocker_id = r.id and b.blocked_id in (l.shown_id, l.shown_starter_id))
               or (b.blocker_id = l.shown_id and$w$, 1);
select pg_temp.reword('private.push_owed_every(text, text, jsonb)',
  'b.blocker_id = l.starter_id', 'b.blocker_id = l.shown_starter_id', 2);

-- A mention.
select pg_temp.reword('public.chat_post_mention_notify()',
$w$        where (b.blocker_id = r.id and b.blocked_id in (who, private.chat_topic_starter(tp.id)))
           or (b.blocker_id = who and b.blocked_id = r.id)
           or (b.blocker_id = private.chat_topic_starter(tp.id) and$w$,
$w$        where (b.blocker_id = r.id and b.blocked_id in (new.author_id, tp.author_id))
           or (b.blocker_id = new.author_id and b.blocked_id = r.id)
           or (b.blocker_id = tp.author_id and$w$, 1);

-- Reviews.
select pg_temp.reword('public.reviews_for(uuid, uuid)',
  '(r.author_id is null or not public.members_blocked(auth.uid(), r.author_id))',
  '(r.author_id is null or r.anonymous or not public.members_blocked(auth.uid(), r.author_id))', 1);

drop function pg_temp.reword(regprocedure, text, text, integer);
