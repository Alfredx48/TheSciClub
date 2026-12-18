-- Run after 20261217210000. All rows are rolled back.
begin;

insert into public.delivery_log (channel, kind, outcome, message_id, address_hash) values
  ('email', 'Probe one', 'sent', 'probe-email-1', 'probe-hash'),
  ('email', 'Probe one', 'delivered', 'probe-email-1', 'probe-hash'),
  ('email', 'Probe two', 'sent', 'probe-email-2', 'other-hash');
insert into public.delivery_log (channel, kind, outcome) values
  ('push', 'probe', 'sent'), ('push', 'probe', 'gone');

do $$
declare
  administrator uuid := (select id from public.members where is_admin and status = 'active' limit 1);
  latest jsonb;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', administrator)::text, true);
  latest := public.admin_deliveries(1, null) -> 'latest';
  if (select count(*) from jsonb_array_elements(latest) x where x->>'kind' = 'Probe one') <> 1
     or not exists (select 1 from jsonb_array_elements(latest) x
                     where x->>'kind' = 'Probe one' and x->>'outcome' = 'delivered') then
    raise exception 'An email should be listed once, as it last stood: %', latest;
  end if;
  if not exists (select 1 from jsonb_array_elements(latest) x where x->>'kind' = 'Probe two') then
    raise exception 'An email that was only sent should be listed';
  end if;
  if not exists (select 1 from jsonb_array_elements(latest) x
                  where x->>'channel' = 'push' and x->>'outcome' = 'sent') then
    raise exception 'A push that arrived should be listed too (20261217210000)';
  end if;
  if not exists (select 1 from jsonb_array_elements(latest) x where x->>'outcome' = 'gone') then
    raise exception 'A push that did not arrive should be listed';
  end if;
end $$;

-- Who each went to (20261217200000): a push by its member, an email by its address's hash,
-- and a push about a group's messages names the group.
do $$
declare
  administrator uuid := (select id from public.members where is_admin and status = 'active' limit 1);
  member uuid := (select m.id from public.members m join auth.users u on u.id = m.id
                   where m.status = 'active' and u.email is not null limit 1);
  hash text := (select encode(sha256(convert_to(lower(trim(u.email::text)), 'UTF8')), 'hex')
                  from auth.users u where u.id = member);
  thread uuid;
  latest jsonb;
begin
  insert into public.chat_threads (kind, name) values ('group', 'Probe group') returning id into thread;
  insert into public.delivery_log (channel, kind, outcome, reason, member_id, tag) values
    ('push', 'message', 'skipped', 'probe push', member, 'thread:' || thread::text);
  insert into public.delivery_log (channel, kind, outcome, message_id, address_hash) values
    ('email', 'Probe three', 'delivered', 'probe-email-3', hash);

  perform set_config('request.jwt.claims', jsonb_build_object('sub', administrator)::text, true);
  latest := public.admin_deliveries(1, null) -> 'latest';
  if not exists (select 1 from jsonb_array_elements(latest) x
                  where x->>'reason' = 'probe push' and (x->>'to_id')::uuid = member
                    and x->>'to_name' is not null and x->>'about' = 'Probe group') then
    raise exception 'A push should name its member and its group: %', latest;
  end if;
  if not exists (select 1 from jsonb_array_elements(latest) x
                  where x->>'kind' = 'Probe three' and (x->>'to_id')::uuid = member) then
    raise exception 'An email should name the member its address belongs to: %', latest;
  end if;
  if exists (select 1 from jsonb_array_elements(latest) x
              where x->>'kind' = 'Probe two' and x->>'to_id' is not null) then
    raise exception 'An address that is nobody''s should name nobody';
  end if;
end $$;

rollback;
