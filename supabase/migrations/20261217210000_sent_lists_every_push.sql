-- ============================================================================
-- Admin › Sent lists every push, not only those that did not arrive
-- ============================================================================
-- An administrator, 2026-12-17: "Yes, let's show every push" (after
-- 20261217200000 named who each went to). The latest list held every email
-- and only the pushes that failed; it now holds pushes that arrived too, each
-- with its member. Each kind keeps its own newest rows (60 emails, 100 pushes
-- that did not arrive, 300 that did), so pushes that arrived, by far the
-- most, never crowd the failures out. The admin site shows one notification's
-- pushes (same time, kind and group) as one row that opens to list who
-- ("Can we group group messages into one expandable row maybe?").
--
-- Expand only: same signature, same fields.
--
-- Probe: supabase/tests/sent-lists-every-email.sql.
-- ============================================================================

create or replace function public.admin_deliveries(p_days integer DEFAULT 7, p_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 90));
  wanted text := case when nullif(trim(p_email), '') is null then null
                      else encode(sha256(convert_to(lower(trim(p_email)), 'UTF8')), 'hex') end;
  latest jsonb;
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read what was sent.' using errcode = '42501';
  end if;

  with picked as (
    -- The newest 60 emails, each once, as it last stood (sent, then delivered or bounced).
    select * from (
      select * from (
        select distinct on (coalesce(l.message_id, l.id::text)) l.*
          from public.delivery_log l
         where l.at > since and l.channel = 'email'
           and (wanted is null or l.address_hash = wanted)
         order by coalesce(l.message_id, l.id::text), l.at desc, l.id desc) e
       order by e.at desc limit 60) emails
    union all
    -- Pushes, never when one address is asked about: the newest 100 that did not arrive and
    -- the newest 300 that did, so the many that arrive never crowd out the few that failed.
    -- One group message is a push to each of its members; the admin site shows them as one.
    select * from (
      select * from public.delivery_log l
       where l.at > since and l.channel = 'push' and wanted is null
         and l.outcome not in ('sent', 'delivered')
       order by l.at desc limit 100) f
    union all
    select * from (
      select * from public.delivery_log l
       where l.at > since and l.channel = 'push' and wanted is null
         and l.outcome in ('sent', 'delivered')
       order by l.at desc limit 300) a
  ),
  -- Members whose address one of the listed emails went to.
  emailed as (
    select distinct on (h.hash) h.hash, m.id, m.display_name
      from (select encode(sha256(convert_to(lower(trim(u.email::text)), 'UTF8')), 'hex') as hash, u.id
              from auth.users u
             where u.email is not null) h
      join public.members m on m.id = h.id
     where h.hash in (select p.address_hash from picked p where p.address_hash is not null)
     order by h.hash, m.id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'at', p.at, 'channel', p.channel,
                                               'kind', p.kind, 'outcome', p.outcome,
                                               'reason', p.reason, 'service', p.service,
                                               'device', p.device, 'release', p.release,
                                               'app_version', p.app_version,
                                               'readable', p.message_id is not null,
                                               'to_id', coalesce(pm.id, e.id),
                                               'to_name', coalesce(pm.display_name, e.display_name),
                                               'about', t.name)
                            order by p.at desc), '[]')
    into latest
    from picked p
    left join public.members pm on p.channel = 'push' and pm.id = p.member_id
    left join emailed e on p.channel = 'email' and e.hash = p.address_hash
    left join public.chat_threads t
      on p.channel = 'push' and t.kind = 'group'
     and (p.tag like 'thread:%' or p.tag like 'group_add:%')
     and t.id::text = split_part(p.tag, ':', 2);

  return jsonb_build_object(
    'by_outcome', coalesce((
      select jsonb_agg(jsonb_build_object('channel', d.channel, 'kind', d.kind,
                                          'outcome', d.outcome, 'count', d.n)
                       order by d.channel, d.n desc)
        from (select l.channel, l.kind, l.outcome, count(*) as n
                from public.delivery_log l where l.at > since
               group by 1, 2, 3) d), '[]'),
    'by_device', coalesce((
      select jsonb_agg(jsonb_build_object('device', d.device, 'outcome', d.outcome, 'count', d.n)
                       order by d.n desc)
        from (select l.device, l.outcome, count(*) as n
                from public.delivery_log l where l.at > since and l.channel = 'push'
               group by 1, 2) d), '[]'),
    'latest', latest
  );
end;
$function$
;
