-- ============================================================================
-- API keys: an outside program reaches a chosen, narrow part of the club
-- ============================================================================
-- Asked for on 2026-12-17 so that a scheduled agent can read the feature
-- requests in a room, read and post in one group chat, and know which member
-- wrote each message there. Decided with Ran the same day: administrators
-- only, on the admin site; each key posts as a bot account of its own, under a
-- name the administrator chooses; a key is shown once and lasts a year.
--
-- ---------------------------------------------------------------------------
-- What a key can do, and where that is decided
-- ---------------------------------------------------------------------------
-- A key reaches exactly the group chats and rooms it was given, each read
-- only or read and write, and nothing else: no member list, no direct
-- conversations, no other chat or room, no other member's details. A room
-- reaches all its topics, new ones included.
--
-- Programs that hold a key read words other people wrote, and must be assumed
-- to be steered by them. So nothing here trusts the program: every limit is in
-- the functions below, in the database, and the key is not a session. There
-- is no JWT to mint and no service-role key handed out; a key opens only the
-- api_* functions, and each of them is the whole of its own check:
--
--   api_whoami         what this key is and what it reaches
--   api_chat_messages  a group chat's messages
--   api_send_message   a message in a group chat it may write in
--   api_room_topics    a room's topics, newest activity first or after a time
--   api_topic_posts    a topic's posts
--   api_create_topic   a new topic in a room it may write in
--   api_send_post      a reply in a topic of such a room
--
-- Each one checks twice: that the key was given the chat or room, and that its
-- bot passes the gate a member would (is_thread_member, chat_room_is_readable,
-- chat_can_post_in), asked as the bot. Either failing is a refusal. The
-- results are jsonb, not table rows, so PostgREST cannot embed other tables
-- into them.
--
-- The key travels in the X-Club-Api-Key header (PostgREST hands headers to
-- the database as request.headers). Not Authorization: PostgREST reads that
-- as a JWT. The program sends the project's public key as apikey, as the app
-- does, and runs as anon; without a valid key every api_* call refuses.
--
-- ---------------------------------------------------------------------------
-- Who a key posts as
-- ---------------------------------------------------------------------------
-- Its own bot: a members row with is_bot, behind an auth account with no
-- address and no password, banned for ever, so nobody can sign in as it. Its
-- name is the one the administrator chose with " (bot)" after it, held by a
-- check constraint, so every screen, push and email says it is a bot without a
-- line of the app changed, and no key can be named to pass as a member. It is
-- off Peers and the map and cannot be found to message or add to a group
-- (chat_is_findable reads show_in_browse).
--
-- While a key writes, auth.uid() is its bot (request.jwt.claims, for this
-- transaction only, put back before returning), so the triggers behind a
-- message or a post treat it as any writer: the speed limit, blocking,
-- notifications, reply checks.
--
-- ---------------------------------------------------------------------------
-- Group chats stay private
-- ---------------------------------------------------------------------------
-- Nobody reads a group they are not in, administrators included. So an
-- administrator may give a key only a group chat they are in themselves, and
-- the bot joins it, with the usual "Added ... to the group" line: everybody in
-- the chat sees that a program can read it, and the roster says so for as
-- long as it can. Event and organization chats are not offered: their rosters
-- follow the event and the organization. Another administrator reading the
-- list of keys sees a chat's name only if they are in it too.
--
-- Deleting a key cuts it off at once and takes its bot out of every group. The
-- bot's account stays, so what it wrote keeps its name.
--
-- Expand only: a column, two tables in private, and new functions. Nothing
-- that installed apps call changes.
-- ============================================================================

-- ------------------------------------------------------------------ the bot
alter table public.members
  add column if not exists is_bot boolean not null default false;

comment on column public.members.is_bot is
  'A program''s account, made for an API key (20261217230000). Never a person; set only by admin_create_api_key.';

-- A bot has no birthday, and inventing one would be a lie on the record.
alter table public.members alter column birth_date drop not null;
alter table public.members
  add constraint members_birth_date_unless_bot check (is_bot or birth_date is not null);

-- A bot says so in its name, is never an administrator, and is never shown.
alter table public.members
  add constraint members_bot_says_so check (
    not is_bot
    or (display_name like '% (bot)' and not is_admin and not show_in_browse and not show_on_map)
  );

create or replace function public.assert_adult()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- A program's account, not a person (20261217230000).
  if new.is_bot then
    return new;
  end if;
  if new.birth_date is null then
    raise exception 'A date of birth is required';
  end if;
  if new.birth_date > current_date - interval '18 years' then
    raise exception 'The SCI Club is for adults. You must be 18 or older to join.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- Nobody makes themselves a bot, or a bot a person, from their own session.
create or replace function private.bot_is_set_by_the_club()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and new.is_bot is distinct from (case when tg_op = 'INSERT' then false else old.is_bot end) then
    raise exception 'A bot account is made with an API key, not from a profile.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger members_bot_is_set_by_the_club
  before insert or update of is_bot on public.members
  for each row execute function private.bot_is_set_by_the_club();

-- --------------------------------------------------------------- the tables
-- In private: PostgREST does not serve the schema, and only the functions
-- below read or write these.
create table private.api_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  -- Cascade: an administrator deleting the bot's account ends the key too.
  bot_id uuid not null unique references public.members (id) on delete cascade,
  -- sha-256 of the key. The key itself is shown once and kept nowhere.
  secret_hash bytea not null unique,
  -- Its first characters, to tell one key from another on the page.
  shown_start text not null,
  created_by uuid references public.members (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_used_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid references public.members (id) on delete set null
);

comment on table private.api_keys is
  'An outside program''s key and its bot. See 20261217230000.';

-- One row for each thing a key reaches. `kind` leaves room for more kinds.
create table private.api_key_access (
  key_id uuid not null references private.api_keys (id) on delete cascade,
  kind text not null check (kind in ('group_chat', 'room')),
  thread_id uuid references public.chat_threads (id) on delete cascade,
  room_id text references public.chat_rooms (id) on delete cascade,
  can_write boolean not null default false,
  constraint api_key_access_shape check (
    case kind
      when 'group_chat' then thread_id is not null and room_id is null
      else room_id is not null and thread_id is null
    end
  ),
  unique (key_id, thread_id),
  unique (key_id, room_id)
);

comment on table private.api_key_access is
  'What each API key reaches: a group chat or a room, read only or read and write.';

alter table private.api_keys enable row level security;
alter table private.api_key_access enable row level security;
revoke all on private.api_keys, private.api_key_access from public, anon, authenticated;

-- ------------------------------------------------------------ the key's gate
-- A refusal PostgREST answers with this status and these words.
create or replace function private.api_refuse(status integer, words text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise sqlstate 'PGRST' using
    message = json_build_object('code', 'P0001', 'message', words, 'details', null, 'hint', null)::text,
    detail = json_build_object('status', status, 'headers', json_build_object())::text;
end;
$$;

-- The key this request carries, standing, unexpired, with a standing bot; or
-- a refusal. Then the bot is auth.uid() until private.api_done puts it back.
create or replace function private.api_key_in_use()
returns private.api_keys
language plpgsql
security definer
set search_path = ''
as $$
declare
  raw text;
  k private.api_keys;
begin
  raw := btrim(coalesce(
    nullif(current_setting('request.headers', true), '')::json ->> 'x-club-api-key', ''));
  if raw = '' then
    perform private.api_refuse(401, 'Send the API key in the X-Club-Api-Key header.');
  end if;

  select * into k from private.api_keys a
   where a.secret_hash = extensions.digest(raw, 'sha256')
     and a.deleted_at is null
     and a.expires_at > now();
  if k.id is null then
    perform private.api_refuse(401, 'That API key is not valid. It may have been deleted or expired.');
  end if;
  if not exists (select 1 from public.members m where m.id = k.bot_id and m.status = 'active') then
    perform private.api_refuse(403, 'This API key''s bot account is paused.');
  end if;

  -- At most once a minute, so a busy program does not write on every read.
  if k.last_used_at is null or k.last_used_at < now() - interval '1 minute' then
    update private.api_keys set last_used_at = now() where id = k.id;
  end if;

  perform set_config('request.jwt.claims',
    json_build_object('sub', k.bot_id, 'role', 'authenticated')::text, true);
  return k;
end;
$$;

-- The caller's own claims back, before an api_* function returns.
create or replace function private.api_done(claims text)
returns void
language sql
set search_path = ''
as $$
  select set_config('request.jwt.claims', coalesce(claims, ''), true);
$$;

-- Whether a key reaches a group chat, to read or to write. As the bot: the
-- key's grant, and the roster a member would need.
create or replace function private.api_reaches_chat(k private.api_keys, chat uuid, write boolean)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
           select 1 from private.api_key_access a
            where a.key_id = k.id and a.kind = 'group_chat' and a.thread_id = chat
              and (a.can_write or not write)
         )
     and public.is_thread_member(chat)
     and (not write or public.is_active_member());
$$;

-- The same for a room: the key's grant, and the room open to members.
create or replace function private.api_reaches_room(k private.api_keys, room text, write boolean)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
           select 1 from private.api_key_access a
            where a.key_id = k.id and a.kind = 'room' and a.room_id = room
              and (a.can_write or not write)
         )
     and public.chat_room_is_readable(room)
     and (not write or public.chat_can_post_in(room));
$$;

-- At most 200 rows a read, 100 if not said.
create or replace function private.api_rows(max_rows integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select least(greatest(coalesce(max_rows, 100), 1), 200);
$$;

-- --------------------------------------------------------- the api functions
create or replace function public.api_whoami()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  claims text := current_setting('request.jwt.claims', true);
  k private.api_keys := private.api_key_in_use();
  answer jsonb;
begin
  select jsonb_build_object(
    'key', jsonb_build_object('id', k.id, 'name', k.name, 'expires_at', k.expires_at),
    'bot', jsonb_build_object('member_id', k.bot_id, 'name', (
      select m.display_name from public.members m where m.id = k.bot_id)),
    'access', coalesce((
      select jsonb_agg(jsonb_build_object(
               'kind', a.kind,
               'id', coalesce(a.thread_id::text, a.room_id),
               'name', coalesce(t.name, r.name),
               'access', case when a.can_write then 'read_write' else 'read' end)
             order by a.kind, coalesce(t.name, r.name))
        from private.api_key_access a
        left join public.chat_threads t on t.id = a.thread_id
        left join public.chat_rooms r on r.id = a.room_id
       where a.key_id = k.id
         and case a.kind
               when 'group_chat' then public.is_thread_member(a.thread_id)
               else public.chat_room_is_readable(a.room_id)
             end
    ), '[]'::jsonb)
  ) into answer;
  perform private.api_done(claims);
  return answer;
end;
$$;

-- A group chat's messages, oldest first: the latest `max_rows`, or with
-- `since` the first `max_rows` after it, to page forwards. Removed messages
-- are left out, and so are those of anybody blocked either way with the bot.
-- Reading marks them read for the bot, so "Read by" tells the truth.
create or replace function public.api_chat_messages(
  chat uuid, since timestamptz default null, max_rows integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  claims text := current_setting('request.jwt.claims', true);
  k private.api_keys := private.api_key_in_use();
  answer jsonb;
  newest timestamptz;
begin
  if not private.api_reaches_chat(k, chat, false) then
    perform private.api_refuse(403, 'This API key cannot read that chat.');
  end if;

  with picked as (
    select m.*
      from public.chat_messages m
     where m.thread_id = chat
       and m.removed_at is null
       and (since is null or m.created_at > since)
       and (m.author_id is null or not public.members_blocked(k.bot_id, m.author_id))
     order by case when since is null then m.created_at end desc,
              case when since is not null then m.created_at end asc
     limit private.api_rows(max_rows)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id,
           'created_at', p.created_at,
           'author_id', p.author_id,
           'author_name', a.display_name,
           'author_is_bot', coalesce(a.is_bot, false),
           'body', p.body,
           'reply_to', p.reply_to,
           'edited_at', p.edited_at,
           'photographs', cardinality(p.attachments),
           'notice', p.notice,
           'shares_a_post', p.shared_post_id is not null)
         order by p.created_at), '[]'::jsonb),
         max(p.created_at)
    into answer, newest
    from picked p
    left join public.members a on a.id = p.author_id;

  if newest is not null then
    update public.chat_thread_members
       set last_read_at = newest
     where thread_id = chat and member_id = k.bot_id and last_read_at < newest;
  end if;

  perform private.api_done(claims);
  return answer;
end;
$$;

create or replace function public.api_send_message(
  chat uuid, body text, reply_to uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  claims text := current_setting('request.jwt.claims', true);
  k private.api_keys := private.api_key_in_use();
  sent public.chat_messages;
begin
  if not private.api_reaches_chat(k, chat, true) then
    perform private.api_refuse(403, 'This API key cannot write in that chat.');
  end if;
  if char_length(btrim(coalesce(body, ''))) = 0 then
    perform private.api_refuse(400, 'A message needs some words.');
  end if;

  insert into public.chat_messages (thread_id, author_id, body, reply_to)
  values (chat, k.bot_id, btrim(body), reply_to)
  returning * into sent;

  perform private.api_done(claims);
  return jsonb_build_object('id', sent.id, 'created_at', sent.created_at);
end;
$$;

-- A room's topics with their opening post, by latest activity: the most
-- recent `max_rows`, or with `since` the first `max_rows` active after it.
-- An anonymous topic has no author here either.
create or replace function public.api_room_topics(
  room text, since timestamptz default null, max_rows integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  claims text := current_setting('request.jwt.claims', true);
  k private.api_keys := private.api_key_in_use();
  answer jsonb;
begin
  if not private.api_reaches_room(k, room, false) then
    perform private.api_refuse(403, 'This API key cannot read that room.');
  end if;

  with picked as (
    select t.*
      from public.chat_topics t
     where t.room_id = room
       and (since is null or t.last_post_at > since)
       and (t.author_id is null or not public.members_blocked(k.bot_id, t.author_id))
     order by case when since is null then t.last_post_at end desc,
              case when since is not null then t.last_post_at end asc
     limit private.api_rows(max_rows)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id,
           'title', t.title,
           'created_at', t.created_at,
           'last_post_at', t.last_post_at,
           'reply_count', t.reply_count,
           'is_question', t.is_question,
           'anonymous', t.anonymous,
           'author_id', t.author_id,
           'author_name', a.display_name,
           'author_is_bot', coalesce(a.is_bot, false),
           'opening_post_id', o.id,
           'opening_body', case when o.removed_at is null then o.body end,
           'opening_photographs', cardinality(o.attachments))
         order by t.last_post_at desc), '[]'::jsonb)
    into answer
    from picked t
    left join public.members a on a.id = t.author_id
    left join lateral (
      select p.id, p.body, p.removed_at, p.attachments
        from public.chat_posts p
       where p.topic_id = t.id
       order by p.created_at
       limit 1
    ) o on true;

  perform private.api_done(claims);
  return answer;
end;
$$;

-- A topic's posts, oldest first, paged as api_chat_messages is.
create or replace function public.api_topic_posts(
  topic uuid, since timestamptz default null, max_rows integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  claims text := current_setting('request.jwt.claims', true);
  k private.api_keys := private.api_key_in_use();
  its_room text := (select t.room_id from public.chat_topics t where t.id = topic);
  answer jsonb;
begin
  if its_room is null or not private.api_reaches_room(k, its_room, false) then
    perform private.api_refuse(403, 'This API key cannot read that topic.');
  end if;

  with picked as (
    select p.*
      from public.chat_posts p
     where p.topic_id = topic
       and p.removed_at is null
       and (since is null or p.created_at > since)
       and (p.author_id is null or not public.members_blocked(k.bot_id, p.author_id))
     order by case when since is null then p.created_at end desc,
              case when since is not null then p.created_at end asc
     limit private.api_rows(max_rows)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id,
           'created_at', p.created_at,
           'author_id', p.author_id,
           'author_name', a.display_name,
           'author_is_bot', coalesce(a.is_bot, false),
           'anonymous', p.anonymous,
           'body', p.body,
           'reply_to', p.reply_to,
           'edited_at', p.edited_at,
           'photographs', cardinality(p.attachments))
         order by p.created_at), '[]'::jsonb)
    into answer
    from picked p
    left join public.members a on a.id = p.author_id;

  perform private.api_done(claims);
  return answer;
end;
$$;

create or replace function public.api_create_topic(room text, title text, body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  claims text := current_setting('request.jwt.claims', true);
  k private.api_keys := private.api_key_in_use();
  made uuid;
begin
  if not private.api_reaches_room(k, room, true) then
    perform private.api_refuse(403, 'This API key cannot write in that room.');
  end if;
  if char_length(btrim(coalesce(body, ''))) = 0 then
    perform private.api_refuse(400, 'A topic needs some words in its first post.');
  end if;

  made := public.chat_create_topic(room, title, body);

  perform private.api_done(claims);
  return jsonb_build_object('id', made);
end;
$$;

create or replace function public.api_send_post(topic uuid, body text, reply_to uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  claims text := current_setting('request.jwt.claims', true);
  k private.api_keys := private.api_key_in_use();
  its_room text := (select t.room_id from public.chat_topics t where t.id = topic);
  sent public.chat_posts;
begin
  if its_room is null or not private.api_reaches_room(k, its_room, true) then
    perform private.api_refuse(403, 'This API key cannot write in that topic.');
  end if;
  if char_length(btrim(coalesce(body, ''))) = 0 then
    perform private.api_refuse(400, 'A reply needs some words.');
  end if;

  insert into public.chat_posts (topic_id, author_id, body, reply_to)
  values (topic, k.bot_id, btrim(body), reply_to)
  returning * into sent;

  perform private.api_done(claims);
  return jsonb_build_object('id', sent.id, 'created_at', sent.created_at);
end;
$$;

revoke all on function
  public.api_whoami(),
  public.api_chat_messages(uuid, timestamptz, integer),
  public.api_send_message(uuid, text, uuid),
  public.api_room_topics(text, timestamptz, integer),
  public.api_topic_posts(uuid, timestamptz, integer),
  public.api_create_topic(text, text, text),
  public.api_send_post(uuid, text, uuid)
  from public;
grant execute on function
  public.api_whoami(),
  public.api_chat_messages(uuid, timestamptz, integer),
  public.api_send_message(uuid, text, uuid),
  public.api_room_topics(text, timestamptz, integer),
  public.api_topic_posts(uuid, timestamptz, integer),
  public.api_create_topic(text, text, text),
  public.api_send_post(uuid, text, uuid)
  to anon, authenticated;

revoke all on function
  private.api_refuse(integer, text),
  private.api_key_in_use(),
  private.api_done(text),
  private.api_reaches_chat(private.api_keys, uuid, boolean),
  private.api_reaches_room(private.api_keys, text, boolean),
  private.api_rows(integer),
  private.bot_is_set_by_the_club()
  from public, anon, authenticated;

-- ------------------------------------------------------ the administrators'
-- What an administrator may give a key: their own plain group chats, and the
-- open rooms.
create or replace function public.admin_api_key_choices()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an administrator manages API keys.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'group_chats', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id,
               'name', t.name,
               'members', (select count(*) from public.chat_thread_members x where x.thread_id = t.id))
             order by t.last_message_at desc)
        from public.chat_threads t
        join public.chat_thread_members me on me.thread_id = t.id and me.member_id = auth.uid()
       where t.kind = 'group' and t.event_id is null and t.organization_id is null
    ), '[]'::jsonb),
    'rooms', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) order by r.sort_order, r.name)
        from public.chat_rooms r
       where r.opened_at is not null
    ), '[]'::jsonb)
  );
end;
$$;

-- Every key not deleted, newest first, with what it reaches. A group chat the
-- reader is not in is not named to them.
create or replace function public.admin_api_keys()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an administrator manages API keys.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', k.id,
             'name', k.name,
             'bot_id', k.bot_id,
             'bot_name', b.display_name,
             'shown_start', k.shown_start,
             'created_at', k.created_at,
             'created_by_name', c.display_name,
             'expires_at', k.expires_at,
             'expired', k.expires_at <= now(),
             'last_used_at', k.last_used_at,
             'access', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'kind', a.kind,
                        'id', coalesce(a.thread_id::text, a.room_id),
                        'name', case
                                  when a.kind = 'room' then r.name
                                  when exists (
                                    select 1 from public.chat_thread_members me
                                     where me.thread_id = a.thread_id and me.member_id = auth.uid()
                                  ) then t.name
                                end,
                        'bot_in_chat', a.kind = 'room' or exists (
                          select 1 from public.chat_thread_members x
                           where x.thread_id = a.thread_id and x.member_id = k.bot_id),
                        'can_write', a.can_write)
                      order by a.kind, coalesce(t.name, r.name))
                 from private.api_key_access a
                 left join public.chat_threads t on t.id = a.thread_id
                 left join public.chat_rooms r on r.id = a.room_id
                where a.key_id = k.id
             ), '[]'::jsonb))
           order by k.created_at desc)
      from private.api_keys k
      join public.members b on b.id = k.bot_id
      left join public.members c on c.id = k.created_by
     where k.deleted_at is null
  ), '[]'::jsonb);
end;
$$;

-- Make a key: its bot, its access, and the key itself, which is returned here
-- and never again. `access` is [{"kind": "group_chat" | "room", "id": ...,
-- "can_write": true | false}, ...].
create or replace function public.admin_create_api_key(key_name text, bot_name text, access jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  bot uuid := gen_random_uuid();
  their_name text;
  raw text;
  made uuid;
  item jsonb;
  item_kind text;
  item_id text;
  chat uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator manages API keys.' using errcode = '42501';
  end if;

  key_name := btrim(coalesce(key_name, ''));
  if char_length(key_name) not between 1 and 80 then
    raise exception 'Give the key a name, up to 80 characters.' using errcode = '22023';
  end if;
  -- " (bot)" is added here, so it is never typed twice.
  their_name := btrim(regexp_replace(coalesce(bot_name, ''), '\s*\(bot\)\s*$', '', 'i'));
  if char_length(their_name) not between 1 and 40 then
    raise exception 'Give the bot a name, up to 40 characters.' using errcode = '22023';
  end if;
  their_name := their_name || ' (bot)';

  if jsonb_typeof(access) is distinct from 'array' or jsonb_array_length(access) = 0 then
    raise exception 'Choose at least one group chat or room for the key.' using errcode = '22023';
  end if;
  if jsonb_array_length(access) > 50 then
    raise exception 'A key reaches at most 50 chats and rooms.' using errcode = '22023';
  end if;

  -- The bot: an account nobody can sign in to, and its member row.
  insert into auth.users (
    id, instance_id, aud, role, banned_until, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at
  )
  values (
    bot, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'infinity',
    '{"provider": "api_key", "providers": []}'::jsonb, '{}'::jsonb, now(), now()
  );
  insert into public.members (
    id, display_name, is_bot, show_in_browse, show_on_map, level_range
  )
  values (bot, their_name, true, false, false, 'Not sure yet');

  raw := 'sciclub_' || encode(extensions.gen_random_bytes(32), 'hex');
  insert into private.api_keys (name, bot_id, secret_hash, shown_start, created_by, expires_at)
  values (key_name, bot, extensions.digest(raw, 'sha256'), left(raw, 14), me,
          now() + interval '1 year')
  returning id into made;

  for item in select * from jsonb_array_elements(access) loop
    item_kind := item ->> 'kind';
    item_id := item ->> 'id';
    if item_kind = 'group_chat' then
      begin
        chat := item_id::uuid;
      exception when invalid_text_representation then
        raise exception 'There is no such group chat.' using errcode = 'P0002';
      end;
      if not exists (
        select 1 from public.chat_threads t
          join public.chat_thread_members x on x.thread_id = t.id and x.member_id = me
         where t.id = chat and t.kind = 'group' and t.event_id is null and t.organization_id is null
      ) then
        raise exception 'A key can be given only a group chat you are in.' using errcode = '42501';
      end if;
      if (select count(*) from public.chat_thread_members x where x.thread_id = chat)
         >= public.chat_group_cap() then
        raise exception 'That group chat is full, so its bot cannot join it.' using errcode = '22023';
      end if;
      insert into private.api_key_access (key_id, kind, thread_id, can_write)
      values (made, 'group_chat', chat, coalesce((item ->> 'can_write')::boolean, false));

      insert into public.chat_thread_members (thread_id, member_id) values (chat, bot);
      insert into public.chat_messages (thread_id, author_id, body, notice, subject_id)
      values (chat, me, 'Added ' || their_name || ' to the group', 'added', bot);
    elsif item_kind = 'room' then
      if not exists (select 1 from public.chat_rooms r where r.id = item_id and r.opened_at is not null) then
        raise exception 'A key can be given only a room that is open.' using errcode = '22023';
      end if;
      insert into private.api_key_access (key_id, kind, room_id, can_write)
      values (made, 'room', item_id, coalesce((item ->> 'can_write')::boolean, false));
    else
      raise exception 'A key reaches group chats and rooms.' using errcode = '22023';
    end if;
  end loop;

  return jsonb_build_object('id', made, 'key', raw, 'bot_id', bot, 'bot_name', their_name);
exception
  when unique_violation then
    raise exception 'The same chat or room is chosen twice.' using errcode = '22023';
end;
$$;

-- Delete a key: it stops working at once, and its bot leaves every group.
create or replace function public.admin_delete_api_key(key uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  its_bot uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator manages API keys.' using errcode = '42501';
  end if;
  update private.api_keys
     set deleted_at = now(), deleted_by = auth.uid()
   where id = key and deleted_at is null
  returning bot_id into its_bot;
  if its_bot is null then
    raise exception 'There is no such key.' using errcode = 'P0002';
  end if;
  delete from public.chat_thread_members where member_id = its_bot;
end;
$$;

revoke all on function
  public.admin_api_key_choices(),
  public.admin_api_keys(),
  public.admin_create_api_key(text, text, jsonb),
  public.admin_delete_api_key(uuid)
  from public, anon;
grant execute on function
  public.admin_api_key_choices(),
  public.admin_api_keys(),
  public.admin_create_api_key(text, text, jsonb),
  public.admin_delete_api_key(uuid)
  to authenticated;
