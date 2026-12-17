-- ============================================================================
-- The leaderboards every member sees (20261203130000)
-- ============================================================================
-- Ana, Ben, Cy, Dee and Eve each ask a question. Ana's was 10 days ago, so it
-- counts for the last 30 days and lifetime, not the last 7 days. Ben's, Cy's
-- Dee's and Eve's are today. Ana, Ben, Cy and Dee have 300 Wheelie points in
-- all, Eve 299 (the boards open at 300, 20261217130000).
--
-- Ana, Ben and Eve belong to Probe Rowing; Cy and Dee do not. Cy is hidden from
-- Peers. Ana has blocked Dee.
--
--   * Ben's 7-day board has Ben and Dee, not Ana (too long ago) and not Cy
--     (hidden); Cy still sees themself.
--   * Ana's everyone board leaves out Dee (blocked).
--   * Ben's Probe Rowing board has only Ana and Ben, not Eve (under 300).
--   * Cy may not read Probe Rowing's board.
--   * Ben's organizations list Probe Rowing.
--   * Eve may not read a board.
--
-- Expected:
--   "ben week: ana no, ben yes, cy no, dee yes | cy sees self: yes |
--    ana everyone: dee no | rowing: ana yes, ben yes, dee no, eve no |
--    cy reads rowing: refused | ben's orgs: Probe Rowing | eve reads: refused"
-- Run against the test project on 2026-12-03: as expected. Eve's parts added
-- 2026-12-17.
--
--   node --env-file=.env.local <runner> supabase/tests/wheelie-boards.sql
--
-- Ends in an exception, so nothing is kept. Do not point it at the hosted project.
-- ============================================================================

do $$
declare
  ana constant uuid := 'b0a40000-1203-0000-0000-000000000001';
  ben constant uuid := 'b0a40000-1203-0000-0000-000000000002';
  cy constant uuid := 'b0a40000-1203-0000-0000-000000000003';
  dee constant uuid := 'b0a40000-1203-0000-0000-000000000004';
  eve constant uuid := 'b0a40000-1203-0000-0000-000000000005';
  rowing constant uuid := 'b0a40000-1203-0000-0000-0000000000f1';
  board jsonb;
  ben_week text;
  cy_self text;
  ana_everyone text;
  rowing_board text;
  cy_rowing text;
  ben_orgs text;
  eve_reads text;
begin
  insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state) values
    (ana, 'peer', 'active', 'Ana', '19991203001', '1980-01-01', 'T1–T6', null),
    (ben, 'peer', 'active', 'Ben', '19991203002', '1980-01-01', 'T1–T6', null),
    (cy, 'peer', 'active', 'Cy', '19991203003', '1980-01-01', 'T1–T6', null),
    (dee, 'peer', 'active', 'Dee', '19991203004', '1980-01-01', 'T1–T6', null),
    (eve, 'peer', 'active', 'Eve', '19991203005', '1980-01-01', 'T1–T6', null);
  update public.members set show_in_browse = false where id = cy;
  update public.members set show_in_browse = true where id in (ana, ben, dee, eve);
  insert into public.member_blocks (blocker_id, blocked_id) values (ana, dee);

  insert into public.organizations (id, short_code, name, city) values
    (rowing, 'PRBW', 'Probe Rowing', 'Redwood City');
  insert into public.organization_members (organization_id, member_id, joined_via) values
    (rowing, ana, 'join'), (rowing, ben, 'join'), (rowing, eve, 'join');

  insert into public.chat_topics (id, room_id, author_id, title, is_question, created_at)
  select gen_random_uuid(), 'bowel', v.who, 'Probe', true, v.at
    from (values (ana, now() - interval '10 days'), (ben, now()), (cy, now()), (dee, now()), (eve, now())) v (who, at);
  insert into public.chat_posts (topic_id, author_id, body, created_at)
  select t.id, t.author_id, 'Probe', t.created_at
    from public.chat_topics t where t.author_id in (ana, ben, cy, dee, eve);

  perform private.refresh_wheelies();
  update public.member_wheelies set points = 300 where member_id in (ana, ben, cy, dee);
  update public.member_wheelies set points = 299 where member_id = eve;

  perform set_config('request.jwt.claims', json_build_object('sub', ben, 'role', 'authenticated')::text, true);
  board := public.wheelie_board('week');
  select string_agg(n || ' ' || case when exists (
           select 1 from jsonb_array_elements(board -> 'top') e where (e ->> 'member_id')::uuid = id
         ) then 'yes' else 'no' end, ', ' order by n)
    from (values ('ana', ana), ('ben', ben), ('cy', cy), ('dee', dee)) v (n, id)
    into ben_week;
  board := public.wheelie_board('days30', rowing);
  select string_agg(n || ' ' || case when exists (
           select 1 from jsonb_array_elements(board -> 'top') e where (e ->> 'member_id')::uuid = id
         ) then 'yes' else 'no' end, ', ' order by n)
    from (values ('ana', ana), ('ben', ben), ('dee', dee), ('eve', eve)) v (n, id)
    into rowing_board;
  select string_agg(o.name, ', ') from public.wheelie_board_organizations() o
   where o.organization_id = rowing into ben_orgs;

  perform set_config('request.jwt.claims', json_build_object('sub', cy, 'role', 'authenticated')::text, true);
  cy_self := case when public.wheelie_board('week') -> 'me' is not null then 'yes' else 'no' end;
  begin
    perform public.wheelie_board('days30', rowing);
    cy_rowing := 'allowed';
  exception when insufficient_privilege then
    cy_rowing := 'refused';
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  ana_everyone := case when exists (
    select 1 from jsonb_array_elements(public.wheelie_board('lifetime') -> 'top') e
     where (e ->> 'member_id')::uuid = dee
  ) then 'yes' else 'no' end;

  perform set_config('request.jwt.claims', json_build_object('sub', eve, 'role', 'authenticated')::text, true);
  begin
    perform public.wheelie_board('lifetime');
    eve_reads := 'allowed';
  exception when insufficient_privilege then
    eve_reads := 'refused';
  end;

  raise exception 'RESULT ben week: % | cy sees self: % | ana everyone: dee % | rowing: % | cy reads rowing: % | ben''s orgs: % | eve reads: %',
    ben_week, cy_self, ana_everyone, rowing_board, cy_rowing, ben_orgs, eve_reads;
end;
$$;
