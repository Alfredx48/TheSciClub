\set who random(1,1203)
begin;
select set_config('request.jwt.claims',claims,true) as jwt,thread as room from lab.mem where n=:who \gset
set local role authenticated;
select public.home_feed();
select public.my_badge_counts();
select count(*) from public.my_notifications(null,40);
select id from public.chat_messages where thread_id=:room order by created_at desc,id desc limit 40;
commit;
