-- Scope memory and planning changes to the hot read and send paths. No
-- global GUC, admission lock or shared result. PostgREST reuses connections:
-- a reusable plan still evaluates auth.uid(), blocks and message IDs on
-- every execution. The role and search_path settings remain untouched.
-- On Test 2's 1,000-member fixture 384kB spilled heavily; 1664kB avoided
-- that trade-off while using less memory per operation than its 2184kB default.
alter function public.home_feed(text,text,integer) set work_mem='1664kB';
alter function private.live_update_send() set plan_cache_mode=force_generic_plan;
alter function private.live_update_notifications_insert() set plan_cache_mode=force_generic_plan;
alter function private.live_update_notifications_update() set plan_cache_mode=force_generic_plan;
alter function public.notifications_record(text,jsonb) set plan_cache_mode=force_generic_plan;
alter function private.chat_unread_facts_on_message() set plan_cache_mode=force_generic_plan;
