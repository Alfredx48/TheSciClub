create or replace function public.mentioned_members(public.chat_messages)
returns setof public.chat_authors
language plpgsql
stable
security definer
set search_path = ''
rows 3
as $$
declare
  names extensions.citext[];
begin
  if strpos(coalesce($1.body, ''), '@') = 0 then return; end if;
  names := private.mentioned_usernames($1.body)::extensions.citext[];
  if cardinality(names) = 0 then return; end if;
  return query
    select author.* from public.chat_authors author
    where author.id in (
      select member.id from public.members member where member.username = any(names)
    );
end;
$$;
revoke all on function public.mentioned_members(public.chat_messages) from public, anon;
grant execute on function public.mentioned_members(public.chat_messages) to authenticated;
