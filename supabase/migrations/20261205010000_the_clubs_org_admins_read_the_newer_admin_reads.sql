-- ============================================================================
-- The SCI Club's org admins read the admin site's newer reads too
--
-- As 20261204185000, for what came after it: the change log's comments with
-- their pictures (20261204230000), which changes' comments are resolved
-- (20261204220000) and the errors members saw by screen (20261204200000). Each
-- is as it was, with public.is_admin() swapped for public.sees_admin_site();
-- resolving, commenting and adding pictures stay with administrators.
-- ============================================================================

create policy "the club's org admins read the change log's comment pictures"
  on storage.objects for select to authenticated
  using (bucket_id = 'change-comments' and public.sees_admin_site());

create or replace function public.admin_change_log_comments()
 RETURNS TABLE(id uuid, change_key text, author text, mine boolean, body text, created_at timestamp with time zone, photos text[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the change log''s comments.' using errcode = '42501';
  end if;

  return query
    select c.id, c.change_key, m.display_name::text,
           c.author_id is not distinct from (select auth.uid()), c.body, c.created_at, c.photos
      from public.change_log_comments c
      left join public.members m on m.id = c.author_id
     order by c.created_at, c.id;
end;
$function$
;

create or replace function public.admin_change_log_resolved()
 RETURNS TABLE(change_key text, resolved_by text, resolved_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators see which comments are resolved.' using errcode = '42501';
  end if;

  return query
    select r.change_key, m.display_name::text, r.resolved_at
      from public.change_log_resolved r
      left join public.members m on m.id = r.resolved_by
     order by r.resolved_at desc;
end;
$function$
;

create or replace function public.admin_shown_errors(p_days integer DEFAULT 7)
 RETURNS TABLE(message text, source text, screen text, times bigint, devices text[], app_versions text[], first_at timestamp with time zone, last_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the app''s errors.' using errcode = '42501';
  end if;
  return query
    select e.message, e.source, e.screen, count(*),
           array_agg(distinct e.device) filter (where e.device is not null),
           (array_agg(distinct e.app_version) filter (where e.app_version is not null))[1:5],
           min(e.at), max(e.at)
      from public.app_errors e
     where e.kind = 'shown'
       and e.at > now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 90))
     group by e.message, e.source, e.screen
     order by max(e.at) desc
     limit 200;
end;
$function$
;

