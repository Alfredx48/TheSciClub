-- Undo 20261229200000_events_read_from_their_own_calendars_are_drafts_first.sql: the drafts and
-- what administrators corrected on them are gone. public.events was never touched.

drop function public.admin_match_event_draft(uuid, boolean);
drop function public.admin_correct_event_draft(uuid, text, text, text);
drop function public.admin_approve_event_drafts(uuid[], boolean);
drop function public.admin_event_drafts();
drop function private.save_event_drafts(text, text);
drop function private.event_drafts_to_check(text[], text);
drop function private.persons_corrections(jsonb);
drop function private.event_draft_now(jsonb, jsonb);
drop table public.event_drafts;
