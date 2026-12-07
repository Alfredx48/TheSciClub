-- ============================================================================
-- Admin → Members no longer shows who has the club open right now
-- ============================================================================
-- The owner, 2026-12-06: remove the "Online now" feature (20261204170000) and
-- its functions. The app no longer notes itself once a minute (src/lib/here.ts
-- is gone), and Admin → Members no longer lists who did.
--
-- An app copy from before this release may still call note_here until it
-- reloads; that call fails quietly, as any failure of it always did.
--
-- Contract only: two functions and a table dropped, nothing else reads them.
-- ============================================================================

drop function if exists public.admin_online_now();
drop function if exists public.note_here(text, text);
drop table if exists private.member_here;
