-- ============================================================================
-- App feedback is assigned to an administrator, who is told in a chat
-- ============================================================================
-- 2026-12-05: "Add an ability to assign app feedback to people. If assigned
-- they get a message."
--
-- Admin › App feedback (20261204130000) gave each topic of the App Feedback
-- room a status and a priority. It now also has who it is assigned to: one
-- active administrator, or nobody. Assigning tells them in a direct chat from
-- whoever assigned it, with the feedback's title and a link to it on the
-- admin site (https://admin.thesciclub.com/feedback/<first 8 of its id>,
-- short so that a chat shows all of it, as /comment/ is, 20261202210000).
-- Nobody is told when they assign it to themselves, when it already was
-- theirs, or when it is taken off them.
--
-- Who may: assigning is a change, so an administrator only
-- (private.app_feedback_topic_check). Who it is assigned to is read by
-- whoever reads the admin site (public.sees_admin_site, 20261204185000).
--
-- Expand only: three columns and three functions. The functions the admin
-- site already calls are untouched, so the site as it is on live keeps
-- working before and after. Used by the admin site only; the shipped apps
-- never ask for any of it.
--
-- Probe: supabase/tests/app-feedback-assigned.sql.
-- Undo: supabase/undo/20261205200000.sql.
-- ============================================================================

alter table public.app_feedback_triage
  add column if not exists assigned_to uuid references public.members (id) on delete set null,
  add column if not exists assigned_at timestamptz,
  add column if not exists assigned_by uuid references public.members (id) on delete set null;

comment on column public.app_feedback_triage.assigned_to is
  'The administrator this feedback is assigned to, told in a chat when it was. See 20261205200000.';

-- --------------------------------------------------------- who can be given one
create or replace function public.admin_app_feedback_people()
returns table (member_id uuid, name text, me boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.sees_admin_site() then
    raise exception 'Only an administrator can read app feedback.' using errcode = '42501';
  end if;
  return query
    select m.id, m.display_name::text, m.id = auth.uid()
      from public.members m
     where m.is_admin and m.status = 'active'
     order by m.display_name;
end;
$$;

comment on function public.admin_app_feedback_people() is
  'The active administrators app feedback can be assigned to. See 20261205200000.';

revoke all on function public.admin_app_feedback_people() from public, anon;
grant execute on function public.admin_app_feedback_people() to authenticated;

-- ------------------------------------------------------------- who has which
create or replace function public.admin_app_feedback_assigned()
returns table (
  topic_id uuid,
  assigned_to uuid,
  assigned_name text,
  mine boolean,
  assigned_at timestamptz,
  assigned_by_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.sees_admin_site() then
    raise exception 'Only an administrator can read app feedback.' using errcode = '42501';
  end if;
  return query
    select f.topic_id, f.assigned_to, m.display_name::text, f.assigned_to = auth.uid(),
           f.assigned_at, giver.display_name::text
      from public.app_feedback_triage f
      join public.members m on m.id = f.assigned_to
      left join public.members giver on giver.id = f.assigned_by;
end;
$$;

comment on function public.admin_app_feedback_assigned() is
  'Each app feedback that is assigned: to whom, when and by whom. See 20261205200000.';

revoke all on function public.admin_app_feedback_assigned() from public, anon;
grant execute on function public.admin_app_feedback_assigned() to authenticated;

-- ------------------------------------------------------------------ assigning
-- To an active administrator, or to nobody (null). Says who has it now, and
-- whether they were told: one refused a chat (a blocked pair, the speed limit)
-- still has it, untold.
create or replace function public.admin_assign_app_feedback(p_topic uuid, p_member uuid)
returns table (assigned_name text, told boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  who text;
  was uuid;
  about text;
  thread uuid;
  heard boolean := false;
begin
  perform private.app_feedback_topic_check(p_topic);
  if p_member is not null then
    select m.display_name::text into who
      from public.members m
     where m.id = p_member and m.is_admin and m.status = 'active';
    if who is null then
      raise exception 'App feedback is assigned to an administrator.' using errcode = '22023';
    end if;
  end if;

  select f.assigned_to into was from public.app_feedback_triage f where f.topic_id = p_topic;
  if p_member is not distinct from was then
    return query select who, false;
    return;
  end if;

  insert into public.app_feedback_triage as f (topic_id, assigned_to, assigned_at, assigned_by, updated_by)
  values (
    p_topic, p_member,
    case when p_member is not null then now() end,
    case when p_member is not null then me end,
    me
  )
  on conflict (topic_id) do update
    set assigned_to = excluded.assigned_to,
        assigned_at = excluded.assigned_at,
        assigned_by = excluded.assigned_by,
        updated_at = now(),
        updated_by = me;

  if p_member is not null and p_member <> me then
    select btrim(regexp_replace(coalesce(t.title, ''), '\s+', ' ', 'g')) into about
      from public.chat_topics t where t.id = p_topic;
    begin
      thread := public.chat_open_direct(p_member);
      insert into public.chat_messages (thread_id, author_id, body)
      values (
        thread, me,
        'App feedback assigned to you'
        || case when about = '' then '' else ': “' || left(about, 140)
             || case when char_length(about) > 140 then '…' else '' end || '”' end
        || E'\n\n' || 'Read and answer it on the admin site: https://admin.thesciclub.com/feedback/'
        || left(p_topic::text, 8)
      );
      heard := true;
    exception when others then
      null;
    end;
  end if;

  return query select who, heard;
end;
$$;

comment on function public.admin_assign_app_feedback(uuid, uuid) is
  'Assigns app feedback to an active administrator, or to nobody, and tells them in a direct chat. See 20261205200000.';

revoke all on function public.admin_assign_app_feedback(uuid, uuid) from public, anon;
grant execute on function public.admin_assign_app_feedback(uuid, uuid) to authenticated;
