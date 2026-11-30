alter table public.chat_posts
  add column organization_author_id uuid references public.organizations(id) on delete set null;

grant insert (organization_author_id) on public.chat_posts to authenticated;

create function private.check_organization_post_author()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.organization_author_id is null then
    return new;
  end if;

  if new.author_id is distinct from auth.uid()
     or not public.speaks_for(new.organization_author_id)
     or new.anonymous
     or new.reply_to is not null then
    raise exception 'You cannot post as this organization.' using errcode = '42501';
  end if;

  -- Serialize with other posts, which update the topic's activity row.
  perform 1 from public.chat_topics
  where id = new.topic_id and author_id = auth.uid() for no key update;
  if not found or exists (select 1 from public.chat_posts where topic_id = new.topic_id) then
    raise exception 'Only a new topic can be posted as an organization.' using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function private.check_organization_post_author() from public, anon, authenticated;

create trigger check_organization_post_author
before insert on public.chat_posts
for each row when (new.organization_author_id is not null)
execute function private.check_organization_post_author();

create function public.chat_create_topic_as_organization(
  room text, title text, body text, organization uuid,
  attachments text[] default '{}', question boolean default false
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  new_topic uuid;
begin
  if organization is null then
    raise exception 'Choose an organization.' using errcode = '22004';
  end if;

  insert into public.chat_topics (room_id, title, author_id, is_question)
  values (room, btrim(title), auth.uid(), coalesce(question, false))
  returning id into new_topic;

  insert into public.chat_posts (topic_id, author_id, body, attachments, organization_author_id)
  values (new_topic, auth.uid(), btrim(body), coalesce(attachments, '{}'), organization);

  return new_topic;
end;
$$;

revoke all on function public.chat_create_topic_as_organization(text, text, text, uuid, text[], boolean) from public, anon;
grant execute on function public.chat_create_topic_as_organization(text, text, text, uuid, text[], boolean) to authenticated;

drop function public.chat_topic_opening_posts(uuid[]);
create function public.chat_topic_opening_posts(topic_ids uuid[])
returns table (topic_id uuid, post_id uuid, organization_author_id uuid)
language sql stable security invoker set search_path = '' as $$
  select distinct on (p.topic_id) p.topic_id,
    case when p.removed_at is null then p.id else null end,
    p.organization_author_id
  from public.chat_posts p
  where p.topic_id = any(topic_ids)
  order by p.topic_id, p.created_at, p.id;
$$;

revoke all on function public.chat_topic_opening_posts(uuid[]) from public, anon;
grant execute on function public.chat_topic_opening_posts(uuid[]) to authenticated, service_role;
