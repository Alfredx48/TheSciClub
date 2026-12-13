alter function public.home_feed(text,text,integer) reset work_mem;
alter function private.live_update_send() reset plan_cache_mode;
alter function private.live_update_notifications_insert() reset plan_cache_mode;
alter function private.live_update_notifications_update() reset plan_cache_mode;
alter function public.notifications_record(text,jsonb) reset plan_cache_mode;
alter function private.chat_unread_facts_on_message() reset plan_cache_mode;
