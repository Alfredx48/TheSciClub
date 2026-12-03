-- ============================================================================
-- Members suggest changes to the equipment wiki (2026-12-03)
-- ============================================================================
-- The owner, 2026-12-03: every member sees Edit on a wiki product, as on any
-- wiki. An editor (an administrator, an org admin or a mentor,
-- 20261203220000) saves; any other member's Save is a suggestion, which an
-- editor approves or declines. What a product says about who it suits is
-- close to medical advice, which CONTEXT.md puts among the things that end a
-- membership, so it is read by an editor before anybody else sees it.
--
--   - A suggestion holds only the fields it changes, and what each said when
--     it was made, so an editor sees the change and whether the page has
--     moved on since. Not the category, the picture or hiding: those stay
--     with editors.
--   - The member reads their own suggestions and what became of them; an
--     editor reads every one waiting, except from a member either of them
--     blocked (an administrator reads all: blocking never limits an
--     administrator's tools).
--   - Approving saves it through equipment_save as the editor, so History
--     keeps what the product was as for any change, and names who suggested
--     it (equipment_edits.suggested_by).
--   - At most ten waiting from one member.
-- ============================================================================

alter table public.equipment_edits
  add column suggested_by uuid references public.members (id) on delete set null;

comment on column public.equipment_edits.suggested_by is
  'The member whose suggestion this change was, when an editor approved one (equipment_decide).';

create table public.equipment_suggestions (
  id uuid primary key default gen_random_uuid(),
  equipment_id text not null references public.equipment (id) on delete cascade,
  suggested_by uuid references public.members (id) on delete set null,
  -- Only the fields it changes, by column name, and what each said then.
  fields jsonb not null check (jsonb_typeof(fields) = 'object'),
  before jsonb not null check (jsonb_typeof(before) = 'object'),
  -- Why, or where it comes from, in the member's words.
  note text not null default '' check (length(note) <= 500),
  status text not null default 'waiting'
    check (status in ('waiting', 'approved', 'declined', 'withdrawn')),
  decided_by uuid references public.members (id) on delete set null,
  decided_at timestamptz,
  -- What the editor said, read by the member.
  decision_note text not null default '' check (length(decision_note) <= 300),
  created_at timestamptz not null default clock_timestamp()
);

comment on table public.equipment_suggestions is
  'Changes a member suggests to an equipment wiki product, for an editor to approve or decline. The member reads their own; editors read those waiting.';

create index equipment_suggestions_waiting_idx
  on public.equipment_suggestions (created_at) where status = 'waiting';
create index equipment_suggestions_member_idx
  on public.equipment_suggestions (suggested_by, created_at desc);

alter table public.equipment_suggestions enable row level security;

create policy "a member reads their own suggestions, an editor every one"
  on public.equipment_suggestions for select
  to authenticated
  using (
    public.is_member()
    and (suggested_by = auth.uid() or public.can_edit_equipment())
  );

revoke all on public.equipment_suggestions from public, anon, authenticated;
grant select on public.equipment_suggestions to authenticated;

-- ------------------------------------------------------------- suggesting --
create function public.equipment_suggestable_fields()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array(
    select f from unnest(public.equipment_editable_fields()) f
     where f not in ('category_id', 'photo_path', 'photo_alt', 'photo_found_at', 'hidden')
  );
$$;

revoke all on function public.equipment_suggestable_fields() from public, anon;
grant execute on function public.equipment_suggestable_fields() to authenticated;

/** A member suggests a change to a product. Returns the suggestion's id. */
create function public.equipment_suggest(p_id text, p_fields jsonb, p_note text default '')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  now_is jsonb;
  unknown text[];
  kept jsonb := '{}';
  was jsonb := '{}';
  k text;
  saved uuid;
begin
  if not public.is_member() then
    raise exception 'Only members can suggest a change.' using errcode = '42501';
  end if;
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'Nothing to suggest.' using errcode = '22023';
  end if;
  select array_agg(key) into unknown
    from jsonb_object_keys(p_fields) key
   where key <> all (public.equipment_suggestable_fields());
  if unknown is not null then
    raise exception 'Not something a suggestion can change: %', array_to_string(unknown, ', ')
      using errcode = '22023';
  end if;

  select to_jsonb(e) into now_is from public.equipment e where e.id = p_id and e.hidden_at is null;
  if now_is is null then
    raise exception 'That product is gone.' using errcode = 'P0002';
  end if;

  -- Only what differs from the page as it is now.
  for k in select jsonb_object_keys(p_fields) loop
    if coalesce(p_fields -> k, 'null') is distinct from coalesce(now_is -> k, 'null')
       and not (coalesce(p_fields ->> k, '') = '' and coalesce(now_is ->> k, '') = '') then
      kept := kept || jsonb_build_object(k, p_fields -> k);
      was := was || jsonb_build_object(k, now_is -> k);
    end if;
  end loop;
  if kept = '{}' then
    raise exception 'Nothing changed.' using errcode = '22023';
  end if;
  if (kept ? 'manufacturer' and btrim(coalesce(kept ->> 'manufacturer', '')) = '')
     or (kept ? 'model' and btrim(coalesce(kept ->> 'model', '')) = '') then
    raise exception 'A product keeps its maker and model.' using errcode = '22023';
  end if;

  if (select count(*) from public.equipment_suggestions
       where suggested_by = auth.uid() and status = 'waiting') >= 10 then
    raise exception 'You have ten suggestions waiting already. They will be looked at soon.'
      using errcode = '54000';
  end if;

  insert into public.equipment_suggestions (equipment_id, suggested_by, fields, before, note)
  values (p_id, auth.uid(), kept, was, btrim(coalesce(p_note, '')))
  returning id into saved;
  return saved;
end;
$$;

comment on function public.equipment_suggest(text, jsonb, text) is
  'A member suggests a change to an equipment wiki product; an editor decides it (equipment_decide).';

revoke all on function public.equipment_suggest(text, jsonb, text) from public, anon;
grant execute on function public.equipment_suggest(text, jsonb, text) to authenticated;

/** A member takes back a suggestion still waiting. */
create function public.equipment_withdraw(p_suggestion uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.equipment_suggestions
     set status = 'withdrawn', decided_at = now()
   where id = p_suggestion and suggested_by = auth.uid() and status = 'waiting';
  if not found then
    raise exception 'That suggestion is no longer waiting.' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.equipment_withdraw(uuid) from public, anon;
grant execute on function public.equipment_withdraw(uuid) to authenticated;

-- ---------------------------------------------------------------- deciding --
/** Every suggestion waiting, oldest first, with the product as it is now. Editors only. */
create function public.equipment_suggestions_waiting()
returns table (
  id uuid,
  equipment_id text,
  manufacturer text,
  model text,
  fields jsonb,
  before jsonb,
  now_is jsonb,
  note text,
  suggester_id uuid,
  suggester_name text,
  created_at timestamptz
)
language sql
security definer
stable
set search_path = ''
as $$
  select s.id, s.equipment_id, e.manufacturer, e.model, s.fields, s.before,
         (select jsonb_object_agg(k, to_jsonb(e) -> k) from jsonb_object_keys(s.fields) k),
         s.note, s.suggested_by, coalesce(m.display_name, 'Deleted member'), s.created_at
    from public.equipment_suggestions s
    join public.equipment e on e.id = s.equipment_id
    left join public.members m on m.id = s.suggested_by
   where s.status = 'waiting'
     and public.can_edit_equipment()
     and (public.is_admin() or s.suggested_by is null
          or not public.members_blocked(auth.uid(), s.suggested_by))
   order by s.created_at;
$$;

revoke all on function public.equipment_suggestions_waiting() from public, anon;
grant execute on function public.equipment_suggestions_waiting() to authenticated;

/** An editor approves (saves it) or declines a suggestion, with a word for the member. */
create function public.equipment_decide(p_suggestion uuid, p_approve boolean, p_note text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.equipment_suggestions;
  edit uuid;
begin
  if not public.can_edit_equipment() then
    raise exception 'Only administrators, org admins and mentors can decide a suggestion.'
      using errcode = '42501';
  end if;
  select * into s from public.equipment_suggestions where id = p_suggestion for update;
  if not found or s.status <> 'waiting' then
    raise exception 'That suggestion is no longer waiting.' using errcode = 'P0002';
  end if;

  if p_approve then
    perform public.equipment_save(s.equipment_id, s.fields);
    -- The version that save kept, if it changed anything: name who suggested it.
    select id into edit from public.equipment_edits
     where equipment_id = s.equipment_id and edited_by = auth.uid()
     order by edited_at desc limit 1;
    if edit is not null then
      update public.equipment_edits set suggested_by = s.suggested_by
       where id = edit and suggested_by is null and edited_at >= now();
    end if;
  end if;

  update public.equipment_suggestions
     set status = case when p_approve then 'approved' else 'declined' end,
         decided_by = auth.uid(),
         decided_at = now(),
         decision_note = left(btrim(coalesce(p_note, '')), 300)
   where id = s.id;
end;
$$;

comment on function public.equipment_decide(uuid, boolean, text) is
  'An editor approves (through equipment_save, naming the suggester in History) or declines a member''s suggestion.';

revoke all on function public.equipment_decide(uuid, boolean, text) from public, anon;
grant execute on function public.equipment_decide(uuid, boolean, text) to authenticated;

-- ------------------------------------------------------------------ history --
-- History names who suggested a change. A new column in what it returns, so
-- the function is made again.
drop function public.equipment_history(text);

create function public.equipment_history(p_id text)
returns table (
  id uuid,
  before jsonb,
  changed text[],
  edited_at timestamptz,
  restored_from uuid,
  editor_id uuid,
  editor_name text,
  suggester_name text
)
language sql
security definer
stable
set search_path = ''
as $$
  select e.id, e.before, e.changed, e.edited_at, e.restored_from, e.edited_by,
         coalesce(m.display_name, 'Deleted member'),
         case when e.suggested_by is null then null
              else coalesce(sm.display_name, 'Deleted member') end
    from public.equipment_edits e
    left join public.members m on m.id = e.edited_by
    left join public.members sm on sm.id = e.suggested_by
   where e.equipment_id = p_id and public.can_edit_equipment()
   order by e.edited_at desc;
$$;

revoke all on function public.equipment_history(text) from public, anon;
grant execute on function public.equipment_history(text) to authenticated;
