-- ============================================================================
-- Surveys: one question on Home (the owner, 2026-11-30)
-- ============================================================================
-- An administrator asks one question: a choice of two to five answers, a
-- score from 1 to 5, or a few words. It shows on Home to each active member
-- (or only those who joined in the last 30 days) until they answer it or say
-- Not now, which is never asked again. A suspended or removed member is never
-- asked.
--
-- Named or anonymous, chosen per survey and said on the card. An anonymous
-- answer keeps no member and only its day; the club keeps separately that the
-- member answered, so it does not ask again. Members never read answers;
-- administrators read them in Admin → Stats → Surveys.
-- ============================================================================

create table public.surveys (
  id uuid primary key default gen_random_uuid(),
  question text not null check (question = btrim(question) and char_length(question) between 3 and 200),
  kind text not null check (kind in ('choice', 'scale', 'text')),
  -- Each 1 to 60 characters: admin_survey_start checks.
  choices text[] check (choices is null or cardinality(choices) between 2 and 5),
  audience text not null default 'all' check (audience in ('all', 'new')),
  anonymous boolean not null default false,
  status text not null default 'running' check (status in ('running', 'ended')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  started_by uuid references public.members (id) on delete set null,
  check ((kind = 'choice') = (choices is not null)),
  check ((status = 'ended') = (ended_at is not null))
);

-- Who was asked and what became of it: answered, or Not now.
create table public.survey_responses (
  survey_id uuid not null references public.surveys (id) on delete cascade,
  member_id uuid not null references public.members (id) on delete cascade,
  outcome text not null check (outcome in ('answered', 'dismissed')),
  primary key (survey_id, member_id)
);

create table public.survey_answers (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references public.surveys (id) on delete cascade,
  -- Null when the survey is anonymous.
  member_id uuid references public.members (id) on delete cascade,
  choice integer,
  score integer check (score between 1 and 5),
  words text check (words is null or char_length(words) between 1 and 1000),
  answered_on date not null default current_date,
  -- Null when the survey is anonymous: the day is enough.
  answered_at timestamptz
);

create index survey_answers_survey_idx on public.survey_answers (survey_id);

alter table public.surveys enable row level security;
alter table public.survey_responses enable row level security;
alter table public.survey_answers enable row level security;
revoke all on public.surveys from public, anon, authenticated;
revoke all on public.survey_responses from public, anon, authenticated;
revoke all on public.survey_answers from public, anon, authenticated;

-- The question waiting for the signed-in member, or null.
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
     and (s.audience = 'all' or m.created_at >= now() - interval '30 days')
     and not exists (
       select 1 from public.survey_responses r where r.survey_id = s.id and r.member_id = m.id)
   order by s.started_at
   limit 1
$$;

create or replace function public.survey_answer(
  p_id uuid, p_choice integer default null, p_score integer default null, p_words text default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  s public.surveys;
  words text := nullif(btrim(coalesce(p_words, '')), '');
begin
  select * into s from public.surveys where id = p_id;
  if not found or s.status <> 'running'
     or not exists (select 1 from public.members m where m.id = me and m.status = 'active') then
    raise exception 'That question is closed.' using errcode = 'P0002';
  end if;
  if (s.kind = 'choice' and (p_choice is null or p_choice < 0 or p_choice >= cardinality(s.choices)))
     or (s.kind = 'scale' and (p_score is null or p_score not between 1 and 5))
     or (s.kind = 'text' and words is null) then
    raise exception 'Choose or write an answer.' using errcode = '22023';
  end if;

  insert into public.survey_responses (survey_id, member_id, outcome)
  values (p_id, me, 'answered')
  on conflict (survey_id, member_id) do nothing;
  if not found then
    raise exception 'You have answered this already.' using errcode = '23505';
  end if;

  insert into public.survey_answers (survey_id, member_id, choice, score, words, answered_at)
  values (
    p_id,
    case when s.anonymous then null else me end,
    case when s.kind = 'choice' then p_choice end,
    case when s.kind = 'scale' then p_score end,
    case when s.kind = 'text' then left(words, 1000) end,
    case when s.anonymous then null else now() end
  );
end;
$$;

create or replace function public.survey_dismiss(p_id uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.survey_responses (survey_id, member_id, outcome)
  select p_id, m.id, 'dismissed' from public.members m where m.id = auth.uid()
  on conflict (survey_id, member_id) do nothing
$$;

revoke all on function public.my_survey() from public, anon;
revoke all on function public.survey_answer(uuid, integer, integer, text) from public, anon;
revoke all on function public.survey_dismiss(uuid) from public, anon;
grant execute on function public.my_survey() to authenticated;
grant execute on function public.survey_answer(uuid, integer, integer, text) to authenticated;
grant execute on function public.survey_dismiss(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- For administrators
-- ---------------------------------------------------------------------------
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
             'audience', s.audience, 'anonymous', s.anonymous, 'status', s.status,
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

create or replace function public.admin_survey_start(
  p_question text, p_kind text, p_choices text[] default null,
  p_audience text default 'all', p_anonymous boolean default false
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  made uuid;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  if p_kind = 'choice' and exists (
       select 1 from unnest(p_choices) c where char_length(btrim(c)) > 60) then
    raise exception 'Each answer to choose from is 60 characters at most.' using errcode = '22023';
  end if;
  insert into public.surveys (question, kind, choices, audience, anonymous, started_by)
  values (
    btrim(p_question), p_kind,
    case when p_kind = 'choice' then (select array_agg(btrim(c)) from unnest(p_choices) c where btrim(c) <> '') end,
    p_audience, p_anonymous, auth.uid())
  returning id into made;
  return made;
end;
$$;

create or replace function public.admin_survey_end(p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  update public.surveys set status = 'ended', ended_at = now() where id = p_id and status = 'running';
end;
$$;

revoke all on function public.admin_surveys() from public, anon;
revoke all on function public.admin_survey_start(text, text, text[], text, boolean) from public, anon;
revoke all on function public.admin_survey_end(uuid) from public, anon;
grant execute on function public.admin_surveys() to authenticated;
grant execute on function public.admin_survey_start(text, text, text[], text, boolean) to authenticated;
grant execute on function public.admin_survey_end(uuid) to authenticated;
