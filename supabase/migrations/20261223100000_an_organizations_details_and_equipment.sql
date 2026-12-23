-- ============================================================================
-- An organization's page says how to reach it, and what equipment it has
-- ============================================================================
-- Asked for 2026-12-22: the organization pages in the app like the public
-- wiki's, "all the social media handles and details", and equipment that is
-- "easy to update … with reviews and pictures".
--
-- organization_details: its website, phone, email, social pages, what it
-- offers, cost, season and hours. An organization's own, never a person's.
-- Changed by whoever may edit the organization (can_edit_organization).
--
-- organization_equipment: what can be used there. Any active member adds
-- some, with up to 4 pictures, under their name. Whoever added it, the
-- organization's org admins and the club's administrators change it or take
-- it off. Any member can report it to the administrators.
--
-- Both are read through organization_extras, by active members. Somebody who
-- blocked the member who added a thing, or whom they blocked, sees the thing
-- and its facts without the name and the pictures.
--
-- picture_url and photo_url are pictures the public wiki already shows, on
-- Able Bodied's own server. Only a migration sets them.
--
-- Probe: supabase/tests/organization-details-and-equipment.sql.
-- Undo: supabase/undo/20261223100000.sql.
-- ============================================================================

create table public.organization_details (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  website text check (website ~ '^https?://' and length(website) <= 500),
  phone text check (length(phone) <= 60),
  email text check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 200),
  -- [{"name": "Instagram", "link": "https://…"}]
  social jsonb not null default '[]' check (jsonb_typeof(social) = 'array'),
  offers text[] not null default '{}',
  cost text check (length(cost) <= 300),
  season text check (length(season) <= 300),
  hours text check (length(hours) <= 600),
  photo_url text check (photo_url ~ '^https://wiki1?\.ablebodied\.org/uploads/'),
  photo_credit text check (length(photo_credit) <= 200),
  updated_at timestamptz not null default now()
);
comment on table public.organization_details is
  'How to reach an organization and what it offers. Read through organization_extras. See 20261223100000.';

create table public.organization_equipment (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  kind text check (length(kind) <= 80),
  about text check (length(about) <= 500),
  -- Null: not known, so nothing is said.
  e_assist text check (e_assist in ('yes', 'option', 'no')),
  quad_friendly text check (quad_friendly in ('yes', 'option', 'no')),
  -- [{"path": "equipment/…", "alt": "…"}]
  photos jsonb not null default '[]' check (jsonb_typeof(photos) = 'array'),
  picture_url text check (picture_url ~ '^https://wiki1?\.ablebodied\.org/uploads/'),
  added_by uuid references public.members (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  removed_at timestamptz
);
create index organization_equipment_organization_idx
  on public.organization_equipment (organization_id) where removed_at is null;
create index organization_equipment_added_by_idx
  on public.organization_equipment (added_by, created_at);
comment on table public.organization_equipment is
  'Equipment that can be used at an organization, added by members. Read through organization_extras. See 20261223100000.';

create table public.organization_equipment_reports (
  id uuid primary key default gen_random_uuid(),
  equipment_id uuid not null references public.organization_equipment (id) on delete cascade,
  reporter_id uuid not null references public.members (id) on delete cascade,
  note text not null default '',
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (equipment_id, reporter_id)
);
create index organization_equipment_reports_reporter_idx
  on public.organization_equipment_reports (reporter_id);

alter table public.organization_details enable row level security;
alter table public.organization_equipment enable row level security;
alter table public.organization_equipment_reports enable row level security;
revoke all on public.organization_details, public.organization_equipment,
  public.organization_equipment_reports from public, anon, authenticated;

-- ---------------------------------------------------------------- pictures --
-- equipment/<a new id>/<file>, as a review's are in reviews/.
create function public.equipment_photo_is_writable(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select object_name ~ '^equipment/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$'
     and public.is_active_member();
$$;
revoke all on function public.equipment_photo_is_writable(text) from public, anon;
grant execute on function public.equipment_photo_is_writable(text) to authenticated;

create policy "a member uploads a picture of equipment"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'photos' and public.equipment_photo_is_writable(name));

-- ----------------------------------------------------------------- reading --
create function public.organization_extras(p_organization uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'details', (
      select to_jsonb(d) - 'organization_id' - 'updated_at'
        from public.organization_details d
       where d.organization_id = p_organization
    ),
    'equipment', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', q.id, 'name', q.name, 'kind', q.kind, 'about', q.about,
               'e_assist', q.e_assist, 'quad_friendly', q.quad_friendly,
               'picture_url', q.picture_url,
               'photos', case when b.blocked then '[]'::jsonb else q.photos end,
               'added_by', case when not b.blocked and a.status = 'active' and a.show_in_browse
                                then a.id end,
               'added_by_name', case when not b.blocked then a.display_name end,
               'can_change', q.added_by = auth.uid()
                             or public.can_edit_organization(p_organization),
               'mine', q.added_by is not distinct from auth.uid()
             ) order by q.created_at, q.name)
        from public.organization_equipment q
        left join public.members a on a.id = q.added_by
        cross join lateral (
          select q.added_by is not null
             and public.members_blocked(auth.uid(), q.added_by) as blocked
        ) b
       where q.organization_id = p_organization and q.removed_at is null
    ), '[]'::jsonb)
  )
  where public.is_member()
    and exists (
      select 1 from public.organizations o where o.id = p_organization and o.removed_at is null
    );
$$;
revoke all on function public.organization_extras(uuid) from public, anon;
grant execute on function public.organization_extras(uuid) to authenticated;

-- ----------------------------------------------------------------- writing --
create function public.save_organization_details(
  p_organization uuid, p_website text, p_phone text, p_email text, p_social jsonb,
  p_offers text[], p_cost text, p_season text, p_hours text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.can_edit_organization(p_organization) then
    raise exception 'You cannot change this organization.' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_social, '[]')) <> 'array'
    or jsonb_array_length(coalesce(p_social, '[]')) > 10
    or exists (
      select 1 from jsonb_array_elements(coalesce(p_social, '[]')) s
       where coalesce(length(s ->> 'name') not between 1 and 40, true)
          or coalesce(s ->> 'link' !~ '^https?://' or length(s ->> 'link') > 500, true)
    ) then
    raise exception 'Each social page needs a link that starts with https://.' using errcode = '22023';
  end if;
  if cardinality(coalesce(p_offers, '{}')) > 20
    or exists (select 1 from unnest(p_offers) o where o is null or length(trim(o)) not between 1 and 120) then
    raise exception 'List at most 20 things they offer, each in a few words.' using errcode = '22023';
  end if;
  insert into public.organization_details as d (
    organization_id, website, phone, email, social, offers, cost, season, hours
  ) values (
    p_organization, nullif(trim(p_website), ''), nullif(trim(p_phone), ''),
    nullif(trim(p_email), ''),
    coalesce((
      select jsonb_agg(jsonb_build_object('name', s ->> 'name', 'link', s ->> 'link') order by n)
        from jsonb_array_elements(p_social) with ordinality x(s, n)
    ), '[]'),
    coalesce(p_offers, '{}'), nullif(trim(p_cost), ''), nullif(trim(p_season), ''),
    nullif(trim(p_hours), '')
  )
  on conflict (organization_id) do update
    set website = excluded.website, phone = excluded.phone, email = excluded.email,
        social = excluded.social, offers = excluded.offers, cost = excluded.cost,
        season = excluded.season, hours = excluded.hours, updated_at = now();
end;
$$;
revoke all on function public.save_organization_details(uuid, text, text, text, jsonb, text[], text, text, text)
  from public, anon;
grant execute on function public.save_organization_details(uuid, text, text, text, jsonb, text[], text, text, text)
  to authenticated;

create function public.save_organization_equipment(
  p_organization uuid, p_id uuid, p_name text, p_kind text, p_about text,
  p_e_assist text, p_quad_friendly text, p_photos jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  was public.organization_equipment;
  item jsonb;
  pictures jsonb := '[]';
  saved uuid;
begin
  if not public.is_active_member() then
    raise exception 'Only an active member can add equipment.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.organizations o where o.id = p_organization and o.removed_at is null
  ) then
    raise exception 'That organization is no longer in the directory.' using errcode = 'P0002';
  end if;
  if p_id is not null then
    select * into was from public.organization_equipment q
     where q.id = p_id and q.organization_id = p_organization and q.removed_at is null
       for update;
    if not found then
      raise exception 'That equipment is no longer listed.' using errcode = 'P0002';
    end if;
    if was.added_by is distinct from me and not public.can_edit_organization(p_organization) then
      raise exception 'Only whoever added it, or an admin of the organization, can change it.'
        using errcode = '42501';
    end if;
  elsif (
    select count(*) from public.organization_equipment q
     where q.added_by = me and q.created_at > now() - interval '1 day'
  ) >= 30 then
    raise exception 'That is a lot for one day. Add the rest tomorrow.' using errcode = '54000';
  end if;

  if jsonb_typeof(coalesce(p_photos, '[]')) <> 'array'
    or jsonb_array_length(coalesce(p_photos, '[]')) > 4 then
    raise exception 'Up to 4 pictures.' using errcode = '22023';
  end if;
  for item in select value from jsonb_array_elements(coalesce(p_photos, '[]')) loop
    if length(coalesce(item ->> 'alt', '')) > 300 then
      raise exception 'A picture''s description can be 300 characters at most.' using errcode = '22023';
    end if;
    -- One it had already, or one this member just uploaded: never somebody else's.
    if not exists (
      select 1 from jsonb_array_elements(coalesce(was.photos, '[]')) p
       where p ->> 'path' = item ->> 'path'
    ) and not exists (
      select 1 from storage.objects o
       where o.bucket_id = 'photos' and o.name = item ->> 'path'
         and o.name like 'equipment/%' and o.owner_id = me::text
    ) then
      raise exception 'That picture was not uploaded.' using errcode = 'P0002';
    end if;
    pictures := pictures || jsonb_build_object('path', item ->> 'path', 'alt', trim(coalesce(item ->> 'alt', '')));
  end loop;

  if p_id is null then
    insert into public.organization_equipment (
      organization_id, name, kind, about, e_assist, quad_friendly, photos, added_by
    ) values (
      p_organization, trim(p_name), nullif(trim(p_kind), ''), nullif(trim(p_about), ''),
      p_e_assist, p_quad_friendly, pictures, me
    ) returning id into saved;
  else
    update public.organization_equipment q
       set name = trim(p_name), kind = nullif(trim(p_kind), ''),
           about = nullif(trim(p_about), ''), e_assist = p_e_assist,
           quad_friendly = p_quad_friendly, photos = pictures, updated_at = now()
     where q.id = p_id returning q.id into saved;
  end if;
  return saved;
end;
$$;
revoke all on function public.save_organization_equipment(uuid, uuid, text, text, text, text, text, jsonb)
  from public, anon;
grant execute on function public.save_organization_equipment(uuid, uuid, text, text, text, text, text, jsonb)
  to authenticated;

create function public.remove_organization_equipment(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.organization_equipment q set removed_at = now()
   where q.id = p_id and q.removed_at is null
     and ((q.added_by = auth.uid() and public.is_active_member())
          or public.can_edit_organization(q.organization_id));
  if not found then
    raise exception 'Only whoever added it, or an admin of the organization, can take it off.'
      using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.remove_organization_equipment(uuid) from public, anon;
grant execute on function public.remove_organization_equipment(uuid) to authenticated;

-- --------------------------------------------------------------- reporting --
create function public.report_organization_equipment(p_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_active_member() then
    raise exception 'Only an active member can report equipment.' using errcode = '42501';
  end if;
  if char_length(coalesce(p_note, '')) > 500 then
    raise exception 'A report can be 500 characters at most.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.organization_equipment q where q.id = p_id and q.removed_at is null
  ) then
    raise exception 'That equipment is no longer listed.' using errcode = 'P0002';
  end if;
  insert into public.organization_equipment_reports (equipment_id, reporter_id, note)
  values (p_id, auth.uid(), btrim(coalesce(p_note, '')))
  on conflict (equipment_id, reporter_id) do update
    set note = excluded.note, resolved_at = null;

  insert into public.notifications as n (member_id, kind, tag)
  select r.id, 'report', 'equipment_report:' || p_id::text
    from public.members r
   where r.is_admin and r.status = 'active' and r.id <> auth.uid()
  on conflict (member_id, tag) where read_at is null
  do update set created_at = clock_timestamp(), count = n.count + 1, seen_at = null;
end;
$$;
revoke all on function public.report_organization_equipment(uuid, text) from public, anon;
grant execute on function public.report_organization_equipment(uuid, text) to authenticated;

create function public.admin_reported_equipment()
returns table (
  equipment_id uuid, organization_id uuid, organization_name text, name text, about text,
  photos jsonb, added_by_name text, notes text[], reports integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select q.id, o.id, o.name, q.name, q.about, q.photos, a.display_name,
         array_remove(array_agg(nullif(x.note, '')), null), count(*)::integer
    from public.organization_equipment_reports x
    join public.organization_equipment q on q.id = x.equipment_id
    join public.organizations o on o.id = q.organization_id
    left join public.members a on a.id = q.added_by
   where public.is_admin() and x.resolved_at is null and q.removed_at is null
   group by q.id, o.id, o.name, a.display_name
   order by min(x.created_at), q.id;
$$;
revoke all on function public.admin_reported_equipment() from public, anon;
grant execute on function public.admin_reported_equipment() to authenticated;

-- Take it off, or leave it; either way its reports are dealt with.
create function public.admin_settle_equipment_report(p_id uuid, p_remove boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can do this.' using errcode = '42501';
  end if;
  if p_remove then
    update public.organization_equipment q set removed_at = now()
     where q.id = p_id and q.removed_at is null;
  end if;
  update public.organization_equipment_reports x set resolved_at = now()
   where x.equipment_id = p_id and x.resolved_at is null;
end;
$$;
revoke all on function public.admin_settle_equipment_report(uuid, boolean) from public, anon;
grant execute on function public.admin_settle_equipment_report(uuid, boolean) to authenticated;

notify pgrst, 'reload schema';
