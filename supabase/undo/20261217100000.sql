create or replace function public.mentioned_members(public.chat_messages)
returns setof public.chat_authors
language sql
stable
security definer
set search_path = ''
rows 3
as $$
  select a.*
    from public.chat_authors a
   where a.id in (
     select m.id
       from public.members m
      where m.username = any (private.mentioned_usernames($1.body)::extensions.citext[])
   );
$$;
revoke all on function public.mentioned_members(public.chat_messages) from public, anon;
grant execute on function public.mentioned_members(public.chat_messages) to authenticated;
