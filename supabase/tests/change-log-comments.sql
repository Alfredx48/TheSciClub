-- Run after 20261130210000. Everything is rolled back.
-- The change log's comments are for administrators: nobody else reads, writes or takes one
-- back, nobody reaches the table itself, and a comment tells whoever made the change (and
-- whoever commented before) in a direct chat from the one who wrote it, with a link to it.
begin;

do $$
declare
  first_admin uuid;
  second_admin uuid;
  member uuid;
  written record;
  answered record;
  alone record;
  thread uuid;
  sent text;
  listed integer;
begin
  if has_function_privilege('anon', 'public.admin_change_log_comments()', 'execute')
     or has_function_privilege('anon', 'public.admin_comment_on_change(text, text, text, text)', 'execute')
     or has_function_privilege('anon', 'public.admin_delete_change_comment(uuid)', 'execute') then
    raise exception 'Anonymous clients can reach the comments';
  end if;
  if has_table_privilege('authenticated', 'public.change_log_comments', 'select')
     or has_table_privilege('authenticated', 'public.change_log_comments', 'insert')
     or has_table_privilege('authenticated', 'public.change_log_comments', 'delete')
     or has_table_privilege('anon', 'public.change_log_comments', 'select') then
    raise exception 'The table can be reached without the functions';
  end if;

  -- Two administrators with first names nobody else has, and a member who is neither.
  select id into strict first_admin from public.members
   where is_admin and status = 'active' order by created_at limit 1;
  select id into strict second_admin from public.members
   where status = 'active' and id <> first_admin order by is_admin desc, created_at limit 1;
  select id into strict member from public.members
   where not is_admin and status = 'active' and id not in (first_admin, second_admin) limit 1;
  update public.members set is_admin = true, display_name = 'Zebedee Probe' where id = first_admin;
  update public.members set is_admin = true, display_name = 'Quillon Probe' where id = second_admin;

  -- A member who is not an administrator: reads nothing, writes nothing, deletes nothing.
  perform set_config('request.jwt.claim.sub', member::text, true);
  begin
    perform public.admin_change_log_comments();
    raise exception 'A member read the comments';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_comment_on_change('0123456789ab', 'Hello', 'A change', 'Quillon');
    raise exception 'A member commented';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_delete_change_comment(gen_random_uuid());
    raise exception 'A member took back a comment';
  exception when insufficient_privilege then null;
  end;

  -- Zebedee comments on Quillon's change: Quillon is told, in their direct chat, by Zebedee,
  -- with a link that names the comment.
  perform set_config('request.jwt.claim.sub', first_admin::text, true);
  select * into strict written
    from public.admin_comment_on_change('0123456789ab', '  Does this cover the iPad?  ', 'A   change', 'quillon');
  if written.told is distinct from array['Quillon Probe'] then
    raise exception 'The one who made the change was not the one told: %', written.told;
  end if;
  select t.id into strict thread from public.chat_threads t
   where t.direct_key = least(first_admin, second_admin)::text || ':' || greatest(first_admin, second_admin)::text;
  select m.body into strict sent from public.chat_messages m
   where m.thread_id = thread and m.author_id = first_admin
     and m.body like '%/comment/' || left(written.id::text, 8);
  if sent not like 'Comment on a change in the change log: “A change”%'
     or sent not like '%Does this cover the iPad?%'
     or sent not like '%Read and answer it on the admin site: https://admin.thesciclub.com/comment/' || left(written.id::text, 8) then
    raise exception 'The chat message does not say what, or where: %', sent;
  end if;

  -- Quillon answers under their own change: nobody is told for having made it, but Zebedee,
  -- who commented before, is.
  perform set_config('request.jwt.claim.sub', second_admin::text, true);
  select * into strict answered
    from public.admin_comment_on_change('0123456789ab', 'It does.', 'A change', 'Quillon');
  if answered.told is distinct from array['Zebedee Probe'] then
    raise exception 'An answer did not reach the one who asked: %', answered.told;
  end if;

  -- A change made by nobody the club knows, with no comments yet: it stands, nobody is told.
  select * into strict alone
    from public.admin_comment_on_change('ba9876543210', 'A note to self.', 'Another', 'Nobody');
  if cardinality(alone.told) <> 0 then
    raise exception 'Somebody was told of a comment on nobody''s change: %', alone.told;
  end if;

  -- Only a change's key, and only with words.
  begin
    perform public.admin_comment_on_change('not a key', 'Hello', 'A change', 'Quillon');
    raise exception 'Something that is not a key was commented on';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.admin_comment_on_change('0123456789ab', '   ', 'A change', 'Quillon');
    raise exception 'A comment with no words was kept';
  exception when invalid_parameter_value then null;
  end;

  -- Listed oldest first, trimmed, each under its writer, the reader's own marked.
  select count(*) into listed from public.admin_change_log_comments() c
   where c.change_key = '0123456789ab';
  if listed <> 2 then
    raise exception 'Two comments on a change are listed % times', listed;
  end if;
  if not exists (
       select 1 from public.admin_change_log_comments() c
        where c.id = written.id and c.author = 'Zebedee Probe' and not c.mine
          and c.body = 'Does this cover the iPad?')
     or not exists (
       select 1 from public.admin_change_log_comments() c
        where c.id = answered.id and c.author = 'Quillon Probe' and c.mine) then
    raise exception 'The comments do not say who wrote them, or whose they are';
  end if;

  -- One's own comes off; somebody else's does not.
  begin
    perform public.admin_delete_change_comment(written.id);
    raise exception 'An administrator took back somebody else''s comment';
  exception when insufficient_privilege then null;
  end;
  perform public.admin_delete_change_comment(answered.id);
  if exists (select 1 from public.admin_change_log_comments() c where c.id = answered.id) then
    raise exception 'A comment taken back is still listed';
  end if;

  raise exception 'RESULT ok: members refused; the maker told in a direct chat with the link; an answer reached the asker; nobody told for nobody''s change; bad key and no words refused; listed by writer; only one''s own taken back';
end;
$$;

rollback;
