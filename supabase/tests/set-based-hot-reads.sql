-- ============================================================================
-- Set-based hot reads (20261204160000)
-- ============================================================================
-- Proves security boundaries and edge-case semantics for the set-based rewrites
-- of browse_members, event_attendees, chat_room_stats, home_topics_ranked,
-- chat_post_view_counts, chat_topics_for, chat_topics_page, and
-- chat_topics_ranked across active, admin, suspended, blocked (both directions),
-- and signed-out callers.
--
--   psql postgresql://postgres:postgres@127.0.0.1:54322/postgres \
--     -v ON_ERROR_STOP=1 -f supabase/tests/set-based-hot-reads.sql
--
-- Rolls back. Do not point it at the hosted project.
-- ============================================================================

\set ON_ERROR_STOP on
\pset pager off

begin;

do $$
declare
  v_viewer    constant uuid := '99000000-1203-0000-0000-000000000001';
  v_peer      constant uuid := '99000000-1203-0000-0000-000000000002';
  v_blocked   constant uuid := '99000000-1203-0000-0000-000000000003';
  v_blocker   constant uuid := '99000000-1203-0000-0000-000000000004';
  v_hidden    constant uuid := '99000000-1203-0000-0000-000000000005';
  v_suspended constant uuid := '99000000-1203-0000-0000-000000000006';
  v_admin     constant uuid := '99000000-1203-0000-0000-000000000007';

  v_org_club  uuid;
  v_club_code text;
  v_org_other constant uuid := '99000000-1203-0001-0000-000000000002';
  v_org_rem   constant uuid := '99000000-1203-0001-0000-000000000003';

  v_ev_club   constant uuid := '99000000-1203-0002-0000-000000000001';
  v_ev_priv   constant uuid := '99000000-1203-0002-0000-000000000002';
  v_ev_priv_i constant uuid := '99000000-1203-0002-0000-000000000003';

  v_t_open    constant uuid := '99000000-1203-0003-0000-000000000001';
  v_t_blocked constant uuid := '99000000-1203-0003-0000-000000000002';
  v_t_anon    constant uuid := '99000000-1203-0003-0000-000000000003';
  v_t_closed  constant uuid := '99000000-1203-0003-0000-000000000004';
  v_t_no_open constant uuid := '99000000-1203-0003-0000-000000000005';
  v_t_boosted constant uuid := '99000000-1203-0003-0000-000000000006';

  v_p_open    constant uuid := '99000000-1203-0004-0000-000000000001';
  v_p_r_top   constant uuid := '99000000-1203-0004-0000-000000000002';
  v_p_r_neg   constant uuid := '99000000-1203-0004-0000-000000000003';
  v_p_r_blk   constant uuid := '99000000-1203-0004-0000-000000000004';
  v_p_r_new   constant uuid := '99000000-1203-0004-0000-000000000005';
  v_p_r_nest  constant uuid := '99000000-1203-0004-0000-000000000006';
  v_p_blocked constant uuid := '99000000-1203-0004-0000-000000000007';
  v_p_anon    constant uuid := '99000000-1203-0004-0000-000000000008';
  v_p_closed  constant uuid := '99000000-1203-0004-0000-000000000009';
  v_p_rem     constant uuid := '99000000-1203-0004-0000-000000000010';
  v_p_boosted constant uuid := '99000000-1203-0004-0000-000000000011';

  v_previews  jsonb;
  v_ids       uuid[];
  v_cnt       bigint;
  v_score     integer;
  v_unread    boolean;
begin
  -- Auth users + members
  insert into auth.users (id, instance_id, aud, role, email) values
    (v_viewer,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sb-viewer@probe.example'),
    (v_peer,      '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sb-peer@probe.example'),
    (v_blocked,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sb-blocked@probe.example'),
    (v_blocker,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sb-blocker@probe.example'),
    (v_hidden,    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sb-hidden@probe.example'),
    (v_suspended, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sb-suspended@probe.example'),
    (v_admin,     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sb-admin@probe.example');

  insert into public.members (
    id, type, status, display_name, phone, birth_date, level_range, state, city,
    is_admin, show_in_browse, injury_date, injury_date_precision, show_injury_date
  ) values
    (v_viewer,    'peer',   'active',    'SB Viewer',    '19991203001', '1985-01-01', 'T1–T6', 'CA', 'Sacramento', false, true,  '2020-03-01', 'month', false),
    (v_peer,      'mentor', 'active',    'SB Peer',      '19991203002', '1982-01-01', 'C5–C8', 'CA', 'Sacramento', false, true,  '2018-06-15', 'day',   true),
    (v_blocked,   'peer',   'active',    'SB Blocked',   '19991203003', '1984-01-01', 'T1–T6', 'CA', 'Sacramento', false, true,  '2019-01-01', 'year',  false),
    (v_blocker,   'peer',   'active',    'SB Blocker',   '19991203004', '1986-01-01', 'T1–T6', 'CA', 'Sacramento', false, true,  null,         null,    false),
    (v_hidden,    'peer',   'active',    'SB Hidden',    '19991203005', '1987-01-01', 'T1–T6', 'CA', 'Sacramento', false, false, null,         null,    false),
    (v_suspended, 'peer',   'suspended', 'SB Suspended', '19991203006', '1988-01-01', 'T1–T6', 'CA', 'Sacramento', false, true,  null,         null,    false),
    (v_admin,     'peer',   'active',    'SB Admin',     '19991203007', '1980-01-01', 'T1–T6', 'CA', 'Sacramento', true,  true,  '2015-05-01', 'year',  false);

  -- Two-way blocks: viewer blocks v_blocked, v_blocker blocks viewer, admin blocks v_blocked
  insert into public.member_blocks (blocker_id, blocked_id) values
    (v_viewer, v_blocked),
    (v_blocker, v_viewer),
    (v_admin, v_blocked);

  -- Organizations (the club org, an active org, and a removed org)
  select id, short_code into v_org_club, v_club_code
    from public.organizations
    where is_the_club and removed_at is null
    limit 1;
  insert into public.organizations (id, name, short_code, is_the_club, removed_at) values
    (v_org_other, 'SB Alpha Org', 'SBA', false, null),
    (v_org_rem,   'SB Removed',   'SBR', false, now());

  insert into public.organization_representatives (member_id, organization_id) values
    (v_peer, v_org_club),
    (v_peer, v_org_other),
    (v_peer, v_org_rem);
  insert into public.organization_mentors (member_id, organization_id) values
    (v_peer, v_org_club),
    (v_peer, v_org_other),
    (v_peer, v_org_rem);

  -- Events & RSVPs
  insert into public.events (id, title, start_time, audience, added_by, host_name) values
    (v_ev_club,   'SB Club Event',           now() + interval '2 days', 'club',   v_admin, 'The Club'),
    (v_ev_priv,   'SB Private Uninvited',    now() + interval '3 days', 'people', v_admin, 'The Club'),
    (v_ev_priv_i, 'SB Private Invited',      now() + interval '4 days', 'people', v_admin, 'The Club');

  insert into public.event_invitees (event_id, member_id, invited_by) values
    (v_ev_priv_i, v_viewer, v_admin);

  insert into public.event_rsvps (event_id, member_id, status) values
    (v_ev_club,   v_peer,      'going'),
    (v_ev_club,   v_blocked,   'going'),
    (v_ev_club,   v_blocker,   'going'),
    (v_ev_club,   v_hidden,    'going'),
    (v_ev_club,   v_suspended, 'going'),
    (v_ev_priv,   v_peer,      'going'),
    (v_ev_priv_i, v_peer,      'going');

  -- Rooms, topics, posts
  insert into public.chat_rooms (id, name, description, category, sort_order, opened_at, show_in_home) values
    ('probe-1203-open',   'Probe 1203 open',   'Open room.',   'Life', 9981, now() - interval '7 days', true),
    ('probe-1203-closed', 'Probe 1203 closed', 'Closed room.', 'Life', 9982, null,                      true);

  insert into public.chat_topics (id, room_id, title, author_id, created_at, last_post_at, reply_count, is_question, anonymous) values
    (v_t_open,    'probe-1203-open',   'SB Open',      v_peer,    now() - interval '6 hours', now() - interval '1 hour',  4, true,  false),
    (v_t_blocked, 'probe-1203-open',   'SB Blocked',   v_blocked, now() - interval '5 hours', now() - interval '2 hours', 0, false, false),
    (v_t_closed,  'probe-1203-closed', 'SB Closed',    v_peer,    now() - interval '3 hours', now() - interval '3 hours', 0, false, false),
    (v_t_no_open, 'probe-1203-open',   'SB Rem Open',  v_peer,    now() - interval '7 hours', now() - interval '7 hours', 0, false, false),
    (v_t_boosted, 'probe-1203-open',   'SB Boosted',   v_peer,    now() - interval '3 days',  now() - interval '3 days',  0, false, false);

  perform set_config('request.jwt.claims', json_build_object('sub', v_blocked, 'role', 'authenticated')::text, true);
  insert into public.chat_topics (id, room_id, title, author_id, created_at, last_post_at, reply_count, is_question, anonymous) values
    (v_t_anon, 'probe-1203-open', 'SB Anon Blk', null, now() - interval '4 hours', now() - interval '3 hours', 0, false, true);
  insert into public.chat_posts (id, topic_id, author_id, body, created_at, reply_to, removed_at, anonymous) values
    (v_p_anon, v_t_anon, null, 'Anon opening', now() - interval '4 hours', null, null, true);
  perform set_config('request.jwt.claims', '', true);

  insert into public.chat_posts (id, topic_id, author_id, body, created_at, reply_to, removed_at, anonymous) values
    (v_p_open,    v_t_open,    v_peer,    'Opening',      now() - interval '6 hours', null,     null,  false),
    (v_p_r_top,   v_t_open,    v_admin,   'Top reply',    now() - interval '5 hours', v_p_open, null,  false),
    (v_p_r_neg,   v_t_open,    v_viewer,  'Downvoted',    now() - interval '4 hours', null,     null,  false),
    (v_p_r_blk,   v_t_open,    v_blocked, 'Blocked rep',  now() - interval '3 hours', null,     null,  false),
    (v_p_r_new,   v_t_open,    v_peer,    'Latest reply', now() - interval '2 hours', null,     null,  false),
    (v_p_r_nest,  v_t_open,    v_admin,   'Side thread',  now() - interval '1 hour',  v_p_r_top, null, false),
    (v_p_blocked, v_t_blocked, v_blocked, 'Blk opening',  now() - interval '5 hours', null,     null,  false),
    (v_p_closed,  v_t_closed,  v_peer,    'Closed post',  now() - interval '3 hours', null,     null,  false),
    (v_p_rem,     v_t_no_open, v_peer,    'Removed open', now() - interval '7 hours', null,     now(), false),
    (v_p_boosted, v_t_boosted, v_peer,    'Boosted open', now() - interval '3 days',  null,     null,  false);

  -- Votes, boost, views, reads, reactions
  insert into public.chat_post_likes (post_id, member_id) values
    (v_p_open,  v_peer),     -- self-like: counts in score, NOT in rank, NOT in view_count
    (v_p_open,  v_viewer),   -- other like: counts in score, rank, view_count
    (v_p_r_top, v_viewer),
    (v_p_r_top, v_peer);
  insert into public.chat_post_downvotes (post_id, member_id) values
    (v_p_r_neg, v_admin);
  insert into public.chat_post_boosts (post_id, admin_id, boosted_at) values
    (v_p_boosted, v_admin, now() - interval '10 minutes');
  insert into public.chat_topic_reads (topic_id, member_id, last_read_at) values
    (v_t_open, v_admin, now()),
    (v_t_open, v_peer,  now()); -- author's own read must NOT count in view_count
  insert into public.chat_post_views (post_id, member_id) values
    (v_p_open, v_admin),   -- already counted via read -> must NOT double-count
    (v_p_open, v_blocked); -- distinct non-author viewer
  insert into public.chat_post_reactions (target_id, member_id, emoji) values
    (v_p_open, v_blocker, '👍');

  -- 1. Active member checks ---------------------------------------------------
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_viewer, 'role', 'authenticated')::text, true);

  -- browse_members: hides blocked both ways, hidden, suspended; keeps own injury_date & org ordering
  assert (select count(*) from public.browse_members where id in (v_blocked, v_blocker, v_hidden, v_suspended)) = 0,
    'browse_members leaked blocked, hidden or suspended member';
  assert (select injury_date from public.browse_members where id = v_viewer) = date '2020-03-01',
    'browse_members hid viewer own injury_date';
  assert (select injury_date from public.browse_members where id = v_admin) is null,
    'browse_members leaked hidden injury_date';
  assert (select jsonb_agg(x->>'short_code') from public.browse_members bm, jsonb_array_elements(bm.represented_organizations) x where bm.id = v_peer)
    = (select jsonb_agg(o.short_code order by o.name, o.id) from public.organizations o where o.id in (v_org_club, v_org_other)),
    'browse_members represented_organizations wrong or included removed org';
  assert (select jsonb_agg(x->>'short_code') from public.browse_members bm, jsonb_array_elements(bm.mentor_organizations) x where bm.id = v_peer)
    = jsonb_build_array('SBA', v_club_code),
    'browse_members mentor_organizations ordering wrong';

  -- event_attendees: only visible events and visible, unblocked, active, show_in_browse members
  assert (select array_agg(member_id order by member_id) from public.event_attendees where event_id = v_ev_club)
    = array[v_peer],
    'event_attendees leaked blocked, hidden or suspended RSVP';
  assert (select count(*) from public.event_attendees where event_id = v_ev_priv) = 0,
    'event_attendees leaked uninvited private event';
  assert (select count(*) from public.event_attendees where event_id = v_ev_priv_i) = 1,
    'event_attendees hid invited private event';

  -- chat_room_stats: open room visible, closed room hidden
  assert (select count(*) from public.chat_room_stats where room_id = 'probe-1203-closed') = 0,
    'chat_room_stats leaked closed room to non-admin';
  assert (select topic_count from public.chat_room_stats where room_id = 'probe-1203-open') = 5,
    'chat_room_stats topic_count mismatch';

  -- home_topics_ranked: hides blocked, anonymous-by-blocked, closed; boosts v_t_boosted above v_t_no_open;
  -- previews on v_t_open are top (v_p_r_top) + latest (v_p_r_new), skipping negative/blocked/side-thread
  assert (select count(*) from public.home_topics_ranked(100) where topic_id in (v_t_blocked, v_t_anon, v_t_closed)) = 0,
    'home_topics_ranked leaked blocked, anonymous-blocked or closed topic';
  select previews into v_previews from public.home_topics_ranked(100) where topic_id = v_t_open;
  assert v_previews = jsonb_build_array(
    jsonb_build_object('id', v_p_r_top, 'kind', 'top'),
    jsonb_build_object('id', v_p_r_new, 'kind', 'latest')
  ), 'home_topics_ranked previews mismatch: ' || coalesce(v_previews::text, 'null');

  -- chat_post_view_counts: excludes removed & closed; counts viewer(like) + admin(read+view=1) + blocked(view) + blocker(reaction) = 4, excludes author v_peer
  assert (select count(*) from public.chat_post_view_counts(array[v_p_closed, v_p_rem])) = 0,
    'chat_post_view_counts leaked closed or removed post';
  select view_count into v_cnt from public.chat_post_view_counts(array[v_p_open]);
  assert v_cnt = 4, 'chat_post_view_counts expected 4, got ' || coalesce(v_cnt::text, 'null');

  -- chat_topics_for / chat_topics_page / chat_topics_ranked: hiding, unread, score (includes self-like), view_count, participants
  assert (select count(*) from public.chat_topics_for('probe-1203-closed')) = 0,
    'chat_topics_for leaked closed room';
  assert (select count(*) from public.chat_topics_for('probe-1203-open') where id in (v_t_blocked, v_t_anon)) = 0,
    'chat_topics_for leaked blocked or anonymous-blocked topic';
  select view_count, unread, participant_ids into v_cnt, v_unread, v_ids
    from public.chat_topics_for('probe-1203-open') where id = v_t_open;
  assert v_cnt = 4 and v_unread and v_ids = array[v_peer, v_admin, v_viewer],
    'chat_topics_for open topic mismatch';
  assert (select array_agg(id) from public.chat_topics_page('probe-1203-open', 10))
    = (select array_agg(id) from public.chat_topics_for('probe-1203-open')),
    'chat_topics_page order/filter diverged from chat_topics_for';
  select score into v_score from public.chat_topics_ranked('probe-1203-open', 10, 0) where id = v_t_open;
  assert v_score = 2, 'chat_topics_ranked score expected 2 (incl self-like), got ' || coalesce(v_score::text, 'null');
  select score into v_score from public.chat_topics_ranked('probe-1203-open', 10, 0) where id = v_t_no_open;
  assert v_score = 0, 'chat_topics_ranked removed-opening score expected 0';

  -- 2. Admin checks -----------------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  -- browse_members & event_attendees STILL hide admin's own blocks (no admin exception!)
  assert (select count(*) from public.browse_members where id = v_blocked) = 0,
    'browse_members showed blocked member to admin';
  assert (select count(*) from public.event_attendees where event_id = v_ev_club and member_id = v_blocked) = 0,
    'event_attendees showed blocked member to admin';
  -- chat_room_stats & chat_topics_for show closed room to admin
  assert (select count(*) from public.chat_room_stats where room_id = 'probe-1203-closed') = 1,
    'chat_room_stats hid closed room from admin';
  assert (select count(*) from public.chat_topics_for('probe-1203-closed')) = 1,
    'chat_topics_for hid closed room from admin';

  -- 3. Suspended member sees nothing ------------------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', v_suspended, 'role', 'authenticated')::text, true);
  assert (select count(*) from public.browse_members) = 0, 'suspended read browse_members';
  assert (select count(*) from public.event_attendees) = 0, 'suspended read event_attendees';
  assert (select count(*) from public.chat_room_stats) = 0, 'suspended read chat_room_stats';
  assert (select count(*) from public.home_topics_ranked(10)) = 0, 'suspended read home_topics_ranked';
  assert (select count(*) from public.chat_post_view_counts(array[v_p_open])) = 0, 'suspended read chat_post_view_counts';
  assert (select count(*) from public.chat_topics_for('probe-1203-open')) = 0, 'suspended read chat_topics_for';
  assert (select count(*) from public.chat_topics_page('probe-1203-open', 10)) = 0, 'suspended read chat_topics_page';
  assert (select count(*) from public.chat_topics_ranked('probe-1203-open', 10, 0)) = 0, 'suspended read chat_topics_ranked';

  -- 4. Signed-out (anon) privileges remain revoked ----------------------------
  assert not has_table_privilege('anon', 'public.browse_members', 'select'), 'anon can select browse_members';
  assert not has_table_privilege('anon', 'public.event_attendees', 'select'), 'anon can select event_attendees';
  assert not has_table_privilege('anon', 'public.chat_room_stats', 'select'), 'anon can select chat_room_stats';
  assert not has_function_privilege('anon', 'public.home_topics_ranked(integer)', 'execute'), 'anon can exec home_topics_ranked';
  assert not has_function_privilege('anon', 'public.chat_post_view_counts(uuid[])', 'execute'), 'anon can exec chat_post_view_counts';
  assert not has_function_privilege('anon', 'public.chat_topics_for(text)', 'execute'), 'anon can exec chat_topics_for';
  assert not has_function_privilege('anon', 'public.chat_topics_page(text, integer, timestamptz, uuid)', 'execute'), 'anon can exec chat_topics_page';
  assert not has_function_privilege('anon', 'public.chat_topics_ranked(text, integer, integer)', 'execute'), 'anon can exec chat_topics_ranked';

  raise notice 'PASS: set-based hot reads verified across active, admin, suspended, blocked, and anon roles';
end $$;

rollback;
