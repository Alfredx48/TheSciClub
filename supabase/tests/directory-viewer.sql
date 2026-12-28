-- Local only, after 20261228030000. Compare a reused plan across identities
-- with the previous security-barrier view in the same transaction.
\set ON_ERROR_STOP on
begin;
-- A dependent view follows a replacement, so rename the original instead.
alter view public.browse_members rename to directory_candidate;
\ir ../undo/20261228030000.sql
set local plan_cache_mode = force_generic_plan;
prepare directory_rows as
  select coalesce(jsonb_agg(to_jsonb(m) order by display_name,id),'[]') from public.directory_candidate m;
do $$
declare
  who uuid;
  got jsonb;
  expected jsonb;
begin
  for who in
    (select id from public.members order by id limit 5)
    union (select id from public.members where status <> 'active' limit 1)
    union (select id from public.members where not show_age or not show_injury_date limit 1)
    union (select blocker_id from public.member_blocks limit 1)
    union (select blocked_id from public.member_blocks limit 1)
    union select gen_random_uuid()
  loop
    perform set_config('request.jwt.claim.sub',who::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',who)::text,true);
    execute 'execute directory_rows' into got;
    select coalesce(jsonb_agg(to_jsonb(m) order by display_name,id),'[]') into expected from public.browse_members m;
    if got is distinct from expected then raise exception 'Directory changed across identities'; end if;
  end loop;
end $$;
deallocate directory_rows;
rollback;
