-- ============================================================================
-- Surveys ask more groups (the owner, 2026-12-01)
-- ============================================================================
-- Besides every member and those who joined in the last 30 days, a survey can
-- ask people with SCI, relatives and spouses, professionals, mentors, or any
-- group saved under Stats → Groups. A saved group is matched when the member
-- loads Home, so it follows the group as people join it. The group's name is
-- kept with the survey; if the group is deleted, nobody more is asked.
-- ============================================================================

alter table public.surveys drop constraint surveys_audience_check;
alter table public.surveys
  add column group_id uuid references public.admin_cohorts (id) on delete set null,
  add column group_name text,
  add constraint surveys_audience_check check (
    audience in ('all', 'new', 'sci', 'family', 'professional', 'mentor', 'group')),
  add constraint surveys_group_check check ((audience = 'group') = (group_name is not null));

create or replace function public.my_survey()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'id', s.id, 'question', s.question, 'kind', s.kind,
           'choices', s.choices, 'anonymous', s.anonymous)
    from public.surveys s
    join public.members m on m.id = auth.uid() and m.status = 'active' and m.type <> 'organization'
   where s.status = 'running'
     and case s.audience
       when 'all' then true
       when 'new' then m.created_at >= now() - interval '30 days'
       when 'sci' then m.injury_type is null or m.injury_type not in ('family', 'professional')
       when 'family' then m.injury_type = 'family'
       when 'professional' then m.injury_type = 'professional'
       when 'mentor' then m.type = 'mentor'
       when 'group' then s.group_id is not null
         and exists (select 1 from public.cohort_members(s.group_id) g where g.id = m.id)
       else false
     end
     and not exists (
       select 1 from public.survey_responses r where r.survey_id = s.id and r.member_id = m.id)
   order by s.started_at
   limit 1
$$;

create or replace function public.admin_surveys()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', s.id, 'question', s.question, 'kind', s.kind, 'choices', s.choices,
             'audience', s.audience, 'groupName', s.group_name, 'anonymous', s.anonymous, 'status', s.status,
             'startedAt', s.started_at, 'endedAt', s.ended_at,
             'answered', (select count(*) from public.survey_responses r
                           where r.survey_id = s.id and r.outcome = 'answered'),
             'dismissed', (select count(*) from public.survey_responses r
                            where r.survey_id = s.id and r.outcome = 'dismissed'),
             'counts', case s.kind
               when 'choice' then (
                 select jsonb_agg((select count(*) from public.survey_answers a
                                    where a.survey_id = s.id and a.choice = i) order by i)
                   from generate_series(0, cardinality(s.choices) - 1) i)
               when 'scale' then (
                 select jsonb_agg((select count(*) from public.survey_answers a
                                    where a.survey_id = s.id and a.score = i) order by i)
                   from generate_series(1, 5) i)
             end,
             'words', case when s.kind = 'text' then coalesce((
               select jsonb_agg(jsonb_build_object(
                        'words', a.words,
                        'on', a.answered_on,
                        'name', (select m.display_name from public.members m where m.id = a.member_id)
                      ) order by a.answered_on desc, a.answered_at desc nulls last)
                 from (select * from public.survey_answers a
                        where a.survey_id = s.id
                        order by a.answered_on desc limit 300) a
             ), '[]'::jsonb) end
           ) order by s.status = 'ended', s.started_at desc)
      from public.surveys s
  ), '[]'::jsonb);
end;
$$;

drop function public.admin_survey_start(text, text, text[], text, boolean);

create or replace function public.admin_survey_start(
  p_question text, p_kind text, p_choices text[] default null,
  p_audience text default 'all', p_anonymous boolean default false, p_group uuid default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  made uuid;
  named text;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  if p_kind = 'choice' and exists (
       select 1 from unnest(p_choices) c where char_length(btrim(c)) > 60) then
    raise exception 'Each answer to choose from is 60 characters at most.' using errcode = '22023';
  end if;
  if p_audience = 'group' then
    select name into named from public.admin_cohorts where id = p_group;
    if named is null then
      raise exception 'That group is gone. Choose another.' using errcode = '22023';
    end if;
  end if;
  insert into public.surveys (question, kind, choices, audience, anonymous, started_by, group_id, group_name)
  values (
    btrim(p_question), p_kind,
    case when p_kind = 'choice' then (select array_agg(btrim(c)) from unnest(p_choices) c where btrim(c) <> '') end,
    p_audience, p_anonymous, auth.uid(),
    case when p_audience = 'group' then p_group end, named)
  returning id into made;
  return made;
end;
$$;

revoke all on function public.admin_survey_start(text, text, text[], text, boolean, uuid) from public, anon;
grant execute on function public.admin_survey_start(text, text, text[], text, boolean, uuid) to authenticated;
