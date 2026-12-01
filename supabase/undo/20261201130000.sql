-- Undoes 20261201130000: no surveys; their answers are deleted.
begin;
drop function if exists public.admin_survey_end(uuid);
drop function if exists public.admin_survey_start(text, text, text[], text, boolean);
drop function if exists public.admin_surveys();
drop function if exists public.survey_dismiss(uuid);
drop function if exists public.survey_answer(uuid, integer, integer, text);
drop function if exists public.my_survey();
drop table if exists public.survey_answers;
drop table if exists public.survey_responses;
drop table if exists public.surveys;
commit;
