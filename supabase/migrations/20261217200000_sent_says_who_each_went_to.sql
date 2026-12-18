-- ============================================================================
-- Admin › Sent says who each email and push went to, and the group a push was about
-- ============================================================================
-- An administrator, 2026-12-17: "We should add details in admin so we can see
-- details of who the notification is to and why it failed". The list showed
-- what was sent, when and what became of it, but not to whom.
--
-- admin_deliveries' latest rows gain:
--   to_id, to_name  the member it went to. A push keeps its member since
--                   20261209120000; an email keeps only the sha256 of its
--                   address, so it is matched to a member by the same hash.
--                   Null for an address that is nobody's account (an invite)
--                   and for pushes logged before 20261209120000.
--   about           a push about a group's messages: the group's name.
-- Why one failed is already in reason; the admin site words it.
--
-- Only administrators read it, as before (sees_admin_site). Membership is not
-- kept from them (the owner, 2026-11-02).
--
-- Expand only: same signature, every earlier field kept.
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
    select * from (
      -- An email once, as it last stood (sent, then delivered or bounced).
      select distinct on (coalesce(l.message_id, l.id::text)) l.*
        from public.delivery_log l
       where l.at > since and l.channel = 'email'
         and (wanted is null or l.address_hash = wanted)
       order by coalesce(l.message_id, l.id::text), l.at desc, l.id desc) e
    union all
    -- A push only when it did not arrive, and never when one address is asked about.
    select * from public.delivery_log l
     where l.at > since and l.channel = 'push' and wanted is null
       and l.outcome not in ('sent', 'delivered')
    order by at desc limit 60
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
