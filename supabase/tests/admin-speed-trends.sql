-- Compare both metrics against the original readers for hourly and daily buckets.
begin;
insert into public.page_speed_samples (visit, kind, screen, metric, ms, ok, signed_in, installed, mobile)
values ('trend-test-01','load','/home','first-paint',100,true,false,false,false),
       ('trend-test-02','load','/home','first-paint',500,false,false,false,false),
       ('trend-test-03','load','/home','cards-after-tap',150,true,false,false,false);

do $$
declare
  administrator uuid;
  span integer;
  combined jsonb;
  original jsonb;
begin
  if has_function_privilege('anon', 'public.admin_page_speed_trends(integer)', 'execute') then
    raise exception 'Anonymous access to speed trends';
  end if;
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.admin_page_speed_trends(7);
    raise exception 'A non-admin read the speed trends';
  exception when insufficient_privilege then null;
  end;
  select id into strict administrator from public.members where is_admin and status = 'active' limit 1;
  perform set_config('request.jwt.claim.sub', administrator::text, true);
  foreach span in array array[1, 7, 30] loop
    select jsonb_agg(to_jsonb(t) order by t.metric,t.bucket) into combined
      from public.admin_page_speed_trends(span) t;
    select jsonb_agg(to_jsonb(t) order by t.metric,t.bucket) into original
      from (
        select 'first-paint' as metric, a.* from public.admin_page_speed_trend(span,'first-paint') a
        union all
        select 'cards-after-tap', b.* from public.admin_page_speed_trend(span,'cards-after-tap') b
      ) t;
    if combined is distinct from original then
      raise exception 'Changed speed buckets for % days', span;
    end if;
  end loop;
end;
$$;
rollback;
