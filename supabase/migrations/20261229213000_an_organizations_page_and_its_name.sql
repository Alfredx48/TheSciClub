-- ============================================================================
-- An organization's page and its @name are kept in the database
-- ============================================================================
-- What an organization's page says besides its row in the directory (its
-- sports, equipment, photos, places, contact) is one JSON document, in the
-- shape of OrganizationPage in src/lib/organization-page.ts. Whoever may edit
-- the organization (can_edit_organization) may save it. Every save keeps the
-- page as it was, so any earlier one can be brought back.
--
-- An organization's @name (NorCal SCI is @norcalsci) comes from its name and
-- stays when the organization is renamed. An editor may choose another; the
-- old one still leads to it, and stays its own. No member may take an
-- organization's @name, and no organization a member's.
--
-- Members read both. Nothing is written but through the functions here.
--
-- Expand only: tables, functions and triggers added, and username_available
-- given one more condition. Installed apps read a refused username as taken,
-- as they always have. Short codes stay as they are.
-- ============================================================================

create table public.organization_pages (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  page jsonb not null check (jsonb_typeof(page) = 'object' and octet_length(page::text) <= 200000),
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid references public.members (id) on delete set null
);
comment on table public.organization_pages is
  'What an organization''s page says besides its directory row; its shape is OrganizationPage in src/lib/organization-page.ts. See 20261229213000.';

create table public.organization_page_versions (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  page jsonb not null,
  -- When that version was saved and by whom, not when it was replaced.
  saved_at timestamptz not null,
  saved_by uuid references public.members (id) on delete set null
);
create index organization_page_versions_organization_id_idx
  on public.organization_page_versions (organization_id, id desc);
create index organization_page_versions_saved_by_idx
  on public.organization_page_versions (saved_by);
create index organization_pages_updated_by_idx on public.organization_pages (updated_by);
comment on table public.organization_page_versions is
  'An organization''s page as it was before each save, for undo. Read through organization_page_history. See 20261229213000.';

create table public.organization_handles (
  handle text primary key check (handle ~ '^[a-z0-9]{2,48}$'),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- One is shown; the others are earlier ones, which still lead to it.
  is_current boolean not null default true
);
create unique index organization_handles_one_current
  on public.organization_handles (organization_id) where is_current;
create index organization_handles_organization_id_idx
  on public.organization_handles (organization_id);
comment on table public.organization_handles is
  'Organizations'' @names, the current one and earlier ones. See 20261229213000.';

alter table public.organization_pages enable row level security;
alter table public.organization_page_versions enable row level security;
alter table public.organization_handles enable row level security;
revoke all on public.organization_pages, public.organization_page_versions,
  public.organization_handles from public, anon, authenticated;
-- Not who saved it: only editors see that, in its history.
grant select (organization_id, page, updated_at) on public.organization_pages to authenticated;
grant select on public.organization_handles to authenticated;
grant select, insert, update, delete on public.organization_pages,
  public.organization_page_versions, public.organization_handles to service_role;

create policy "members read organization pages"
  on public.organization_pages for select to authenticated
  using ((select public.is_member()));
create policy "members read organization handles"
  on public.organization_handles for select to authenticated
  using ((select public.is_member()));

-- ----------------------------------------------------------------- pages ------

-- Every link in a page is a web address, whoever wrote it, so none can run a script.
create function private.check_organization_page(page jsonb)
returns void language plpgsql immutable set search_path = '' as $$
declare
  part record;
  key text;
begin
  if page is null or jsonb_typeof(page) <> 'object' then
    raise exception 'The page is not readable.' using errcode = '22023';
  end if;
  for part in select * from jsonb_each(page) loop
    if part.key in ('social', 'offers', 'hours', 'photos', 'videos', 'sports', 'equipment',
                    'programs', 'groups', 'places', 'links') then
      if jsonb_typeof(part.value) <> 'array' then
        raise exception 'The page''s % is not a list.', part.key using errcode = '22023';
      end if;
    elsif part.key in ('wiki', 'form', 'lead', 'about', 'website', 'phone', 'email', 'contact',
                       'address', 'cost', 'season', 'gear') then
      if jsonb_typeof(part.value) <> 'string' then
        raise exception 'The page''s % is not text.', part.key using errcode = '22023';
      end if;
    else
      raise exception 'A page has no %.', part.key using errcode = '22023';
    end if;
  end loop;
  foreach key in array array['wiki', 'form', 'website', 'contact', 'link', 'src', 'page',
                             'picture', 'url', 'poster'] loop
    if exists (
      select 1 from jsonb_path_query(page, ('strict $.**.' || key)::jsonpath, '{}', true) as l(address)
       where jsonb_typeof(l.address) <> 'string' or l.address #>> '{}' !~* '^https?://[^\s"<>]+$'
    ) then
      raise exception 'A link has to be a web address that starts with https://.' using errcode = '22023';
    end if;
  end loop;
end;
$$;
revoke all on function private.check_organization_page(jsonb) from public, anon, authenticated;

-- Saves the page, and gives back when: the next save sends that as `seen`, so
-- that nobody writes over a change they have not seen. Null for a first page.
-- PT409 reaches the app as HTTP 409.
create function public.save_organization_page(organization uuid, page jsonb, seen timestamptz)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  old public.organization_pages%rowtype;
  fresh jsonb := save_organization_page.page;
  saved timestamptz := clock_timestamp();
begin
  -- Its row held first: two saves, or a save and a removal, go one after the other.
  perform 1 from public.organizations o where o.id = organization for update;
  if not public.can_edit_organization(organization) then
    raise exception 'You cannot edit this organization.' using errcode = '42501';
  end if;
  perform private.check_organization_page(fresh);

  select * into old from public.organization_pages p where p.organization_id = organization;
  if old.updated_at is distinct from seen then
    raise exception 'Somebody else changed this page. Open it again to see their change.'
      using errcode = 'PT409';
  end if;
  -- Where it is on the wiki is not the editor's to change.
  fresh := (fresh - 'wiki' - 'form') || jsonb_strip_nulls(
    jsonb_build_object('wiki', old.page -> 'wiki', 'form', old.page -> 'form'));
  if fresh = old.page then
    return old.updated_at;
  end if;

  if old.organization_id is not null then
    insert into public.organization_page_versions (organization_id, page, saved_at, saved_by)
    values (organization, old.page, old.updated_at, old.updated_by);
  end if;
  insert into public.organization_pages as p (organization_id, page, updated_at, updated_by)
  values (organization, fresh, saved, auth.uid())
  on conflict (organization_id) do update
    set page = excluded.page, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  return saved;
end;
$$;

-- Its earlier versions, newest first, for whoever may edit it. Bringing one
-- back is a save of its page, so that can be undone too.
create function public.organization_page_history(organization uuid)
returns table (id bigint, page jsonb, saved_at timestamptz, saved_by text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_edit_organization(organization) then
    raise exception 'You cannot edit this organization.' using errcode = '42501';
  end if;
  return query
    select v.id, v.page, v.saved_at, m.display_name
      from public.organization_page_versions v
      left join public.members m on m.id = v.saved_by
     where v.organization_id = organization
     order by v.id desc
     limit 50;
end;
$$;

revoke all on function public.save_organization_page(uuid, jsonb, timestamptz) from public, anon;
revoke all on function public.organization_page_history(uuid) from public, anon;
grant execute on function public.save_organization_page(uuid, jsonb, timestamptz) to authenticated;
grant execute on function public.organization_page_history(uuid) to authenticated;

-- --------------------------------------------------------------- @names ------

-- Whether an organization may have this @name: not a member's, not one held
-- by somebody who is joining, not a reserved one.
create function private.handle_is_free(wanted text)
returns boolean language sql stable security definer set search_path = '' as $$
  select wanted ~ '^[a-z0-9]{2,48}$'
     and not private.username_is_reserved(wanted)
     and not exists (select 1 from public.members m where lower(m.username::text) = wanted)
     and not exists (
       select 1 from public.onboarding_progress p where lower(p.held_username::text) = wanted)
     and not exists (select 1 from public.organization_handles h where h.handle = wanted);
$$;

-- As many whole words as fit in `longest` letters, without a last "of" or "the".
create function private.fitted_words(words text[], longest integer)
returns text language plpgsql immutable set search_path = '' as $$
declare
  kept text[] := '{}';
  word text;
begin
  foreach word in array words loop
    exit when length(array_to_string(kept, '')) + length(word) > longest;
    kept := kept || word;
  end loop;
  while cardinality(kept) > 1
    and kept[cardinality(kept)] = any (array['of', 'and', 'for', 'at', 'in', 'a', 'to', 'the', 'with'])
  loop
    kept := kept[1:cardinality(kept) - 1];
  end loop;
  return coalesce(nullif(array_to_string(kept, ''), ''), left(words[1], longest), '');
end;
$$;

-- The @name an organization gets from its name: its words without "The", Inc,
-- LLC and what is in brackets, up to 24 letters; the short name in brackets,
-- as in "(GLASA)", where they do not fit; more of its words, then a number,
-- where that is taken.
create function private.handle_from_name(name text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  plain text;
  words text[];
  chosen text;
  base text;
  n integer := 2;
begin
  plain := regexp_replace(regexp_replace(name, '\(.*?\)', ' ', 'g'), '^\s*the\s+', '', 'i');
  for turn in 1..2 loop
    words := array(
      select w from regexp_split_to_table(
        lower(regexp_replace(normalize(plain, nfkd), '[\u0300-\u036f''’]', '', 'g')),
        '[^a-z0-9]+') with ordinality as s(w, i)
      where w <> '' and w not in ('inc', 'llc') order by i);
    exit when cardinality(words) > 0;
    plain := name;
  end loop;
  if cardinality(words) = 0 then
    words := array['organization'];
  end if;
  if length(array_to_string(words, '')) > 24 then
    chosen := lower(substring(name from '\(([A-Z]{3,12})\)'));
  end if;
  chosen := coalesce(chosen, private.fitted_words(words, 24));
  if not private.handle_is_free(chosen) then
    chosen := private.fitted_words(words, 45);
  end if;
  base := chosen;
  while not private.handle_is_free(chosen) loop
    chosen := base || n;
    n := n + 1;
  end loop;
  return chosen;
end;
$$;
revoke all on function private.handle_is_free(text) from public, anon, authenticated;
revoke all on function private.fitted_words(text[], integer) from public, anon, authenticated;
revoke all on function private.handle_from_name(text) from public, anon, authenticated;

create function private.organization_gets_a_handle()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('at-names'));
  insert into public.organization_handles (handle, organization_id)
  values (private.handle_from_name(new.name), new.id);
  return new;
end;
$$;
revoke all on function private.organization_gets_a_handle() from public, anon, authenticated;

do $$
declare
  one record;
begin
  for one in select o.id, o.name from public.organizations o order by lower(o.name), o.id loop
    insert into public.organization_handles (handle, organization_id)
    -- The club has its own name, which is reserved from everybody else.
    values (case one.name when 'The SCI Club' then 'sciclub'
            else private.handle_from_name(one.name) end, one.id);
  end loop;
end;
$$;

create trigger organization_gets_a_handle
  after insert on public.organizations
  for each row execute function private.organization_gets_a_handle();

-- Chooses another @name, or goes back to an earlier one of its own.
create function public.set_organization_handle(organization uuid, wanted text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  chosen text := lower(ltrim(btrim(wanted), '@'));
  whose uuid;
begin
  perform 1 from public.organizations o where o.id = organization for update;
  if not public.can_edit_organization(organization) then
    raise exception 'You cannot edit this organization.' using errcode = '42501';
  end if;
  if chosen is null or chosen !~ '^[a-z0-9]{2,48}$' then
    raise exception 'An @name is 2 to 48 letters and numbers.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('at-names'));
  select h.organization_id into whose from public.organization_handles h where h.handle = chosen;
  if whose is distinct from organization and not private.handle_is_free(chosen) then
    raise exception '@% is taken.', chosen using errcode = '23505';
  end if;
  update public.organization_handles h set is_current = false
   where h.organization_id = organization and h.is_current;
  insert into public.organization_handles as h (handle, organization_id) values (chosen, organization)
  on conflict (handle) do update set is_current = true;
  return chosen;
end;
$$;
revoke all on function public.set_organization_handle(uuid, text) from public, anon;
grant execute on function public.set_organization_handle(uuid, text) to authenticated;

-- An organization's @name is taken, for members. Said as the unique index says
-- it, as for a held name (20261211000000).
create function private.members_username_not_an_organizations()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock_shared(hashtext('at-names'));
  if exists (
    select 1 from public.organization_handles h where h.handle = lower(new.username::text)
  ) then
    raise exception 'duplicate key value violates unique constraint "members_username_key"'
      using errcode = '23505', constraint = 'members_username_key',
            detail = 'That username is an organization''s @name.';
  end if;
  return new;
end;
$$;
revoke all on function private.members_username_not_an_organizations()
  from public, anon, authenticated;
create trigger members_username_not_an_organizations
  before insert or update of username on public.members
  for each row execute function private.members_username_not_an_organizations();

create or replace function public.username_available(name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and private.username_is_valid(public.normalize_email(name))
     and not private.username_is_reserved(public.normalize_email(name))
     and not exists (
       select 1 from public.members m
        where lower(m.username::text) = public.normalize_email(name)
          and m.id <> auth.uid()
     )
     and not exists (
       select 1 from public.onboarding_progress p
        where lower(p.held_username::text) = public.normalize_email(name)
          and p.user_id <> auth.uid()
     )
     and not exists (
       select 1 from public.organization_handles h
        where h.handle = public.normalize_email(name)
     );
$$;
revoke all on function public.username_available(text) from public, anon;
grant execute on function public.username_available(text) to authenticated;
