-- ============================================================================
-- Mentors edit the equipment wiki (2026-12-03)
-- ============================================================================
-- The owner, 2026-12-03: mentors save changes to the wiki directly, as club
-- administrators and org admins do (20261201200000). A mentor is a member the
-- club vouches for and an organization made one, and many know this
-- equipment from their own chairs and bikes. Every other member suggests a
-- change instead (20261203230000).
--
-- can_edit_equipment() gains them; equipment_save and equipment_restore are
-- the same functions as before, their refusal naming mentors too.
-- ============================================================================

create or replace function public.can_edit_equipment()
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select public.is_admin()
      or exists (select 1 from public.my_organizations())
      or exists (
        select 1 from public.members
         where id = auth.uid() and status = 'active' and type = 'mentor'
      );
$$;

comment on function public.can_edit_equipment() is
  'The caller may change the equipment wiki: a club administrator, an active member linked to speak for any organization, or an active mentor.';

create or replace function public.equipment_save(p_id text, p_fields jsonb, p_restored_from uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  was public.equipment;
  now_is public.equipment;
  saved_id text := p_id;
  unknown text[];
  changed text[];
begin
  if not public.can_edit_equipment() then
    raise exception 'Only administrators, org admins and mentors can change the equipment wiki.'
      using errcode = '42501';
  end if;
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'Nothing to save.' using errcode = '22023';
  end if;
  select array_agg(k) into unknown
    from jsonb_object_keys(p_fields) k
   where k <> all (public.equipment_editable_fields());
  if unknown is not null then
    raise exception 'Not a field of a product: %', array_to_string(unknown, ', ')
      using errcode = '22023';
  end if;

  if p_id is null then
    saved_id := 'EQ-' || lpad(nextval('public.equipment_number')::text, 3, '0');
    insert into public.equipment (id, category_id, manufacturer, model, updated_by)
    values (
      saved_id,
      p_fields ->> 'category_id',
      coalesce(p_fields ->> 'manufacturer', ''),
      coalesce(p_fields ->> 'model', ''),
      auth.uid()
    );
  else
    select * into was from public.equipment where id = p_id for update;
    if not found then
      raise exception 'That product is gone.' using errcode = 'P0002';
    end if;
  end if;

  -- Each field the payload names, set from it. jsonb_populate_record does the
  -- casting (dates, the price number) with the column's own type.
  update public.equipment e
     set category_id = coalesce(r.category_id, e.category_id),
         manufacturer = case when p_fields ? 'manufacturer' then r.manufacturer else e.manufacturer end,
         model = case when p_fields ? 'model' then r.model else e.model end,
         summary = case when p_fields ? 'summary' then coalesce(r.summary, '') else e.summary end,
         sub_type = case when p_fields ? 'sub_type' then coalesce(r.sub_type, '') else e.sub_type end,
         propulsion = case when p_fields ? 'propulsion' then coalesce(r.propulsion, '') else e.propulsion end,
         e_assist = case when p_fields ? 'e_assist' then coalesce(r.e_assist, '') else e.e_assist end,
         motor = case when p_fields ? 'motor' then coalesce(r.motor, '') else e.motor end,
         battery = case when p_fields ? 'battery' then coalesce(r.battery, '') else e.battery end,
         top_speed = case when p_fields ? 'top_speed' then coalesce(r.top_speed, '') else e.top_speed end,
         range_text = case when p_fields ? 'range_text' then coalesce(r.range_text, '') else e.range_text end,
         price = case when p_fields ? 'price' then coalesce(r.price, '') else e.price end,
         currency = case when p_fields ? 'currency' then coalesce(r.currency, '') else e.currency end,
         price_usd = case when p_fields ? 'price_usd' then r.price_usd else e.price_usd end,
         price_source = case when p_fields ? 'price_source' then coalesce(r.price_source, '') else e.price_source end,
         prices_checked_on = case when p_fields ? 'prices_checked_on' then r.prices_checked_on else e.prices_checked_on end,
         weight_kg = case when p_fields ? 'weight_kg' then coalesce(r.weight_kg, '') else e.weight_kg end,
         weight_lb = case when p_fields ? 'weight_lb' then coalesce(r.weight_lb, '') else e.weight_lb end,
         length_text = case when p_fields ? 'length_text' then coalesce(r.length_text, '') else e.length_text end,
         width_text = case when p_fields ? 'width_text' then coalesce(r.width_text, '') else e.width_text end,
         height_text = case when p_fields ? 'height_text' then coalesce(r.height_text, '') else e.height_text end,
         seat_height = case when p_fields ? 'seat_height' then coalesce(r.seat_height, '') else e.seat_height end,
         wheel_size = case when p_fields ? 'wheel_size' then coalesce(r.wheel_size, '') else e.wheel_size end,
         gearing = case when p_fields ? 'gearing' then coalesce(r.gearing, '') else e.gearing end,
         brakes = case when p_fields ? 'brakes' then coalesce(r.brakes, '') else e.brakes end,
         frame = case when p_fields ? 'frame' then coalesce(r.frame, '') else e.frame end,
         max_rider_weight = case when p_fields ? 'max_rider_weight' then coalesce(r.max_rider_weight, '') else e.max_rider_weight end,
         suits = case when p_fields ? 'suits' then coalesce(r.suits, '') else e.suits end,
         transport = case when p_fields ? 'transport' then coalesce(r.transport, '') else e.transport end,
         country = case when p_fields ? 'country' then coalesce(r.country, '') else e.country end,
         product_url = case when p_fields ? 'product_url' then coalesce(r.product_url, '') else e.product_url end,
         source_urls = case when p_fields ? 'source_urls' then coalesce(r.source_urls, '') else e.source_urls end,
         notes = case when p_fields ? 'notes' then coalesce(r.notes, '') else e.notes end,
         photo_path = case when p_fields ? 'photo_path' then r.photo_path else e.photo_path end,
         photo_alt = case when p_fields ? 'photo_alt' then coalesce(r.photo_alt, '') else e.photo_alt end,
         photo_found_at = case when p_fields ? 'photo_found_at' then coalesce(r.photo_found_at, '') else e.photo_found_at end,
         hidden_at = case
           when not p_fields ? 'hidden' then e.hidden_at
           when (p_fields ->> 'hidden')::boolean then coalesce(e.hidden_at, now())
           else null
         end,
         updated_at = now(),
         updated_by = auth.uid()
    from jsonb_populate_record(null::public.equipment, p_fields) r
   where e.id = saved_id
  returning e.* into now_is;

  -- What actually changed, compared field by field, so a save that changed
  -- nothing leaves no version behind.
  select coalesce(array_agg(n.key order by n.key), '{}') into changed
    from jsonb_each(to_jsonb(now_is)) n
    left join jsonb_each(coalesce(to_jsonb(was), '{}'::jsonb)) o using (key)
   where n.key not in ('updated_at', 'updated_by', 'created_at')
     and n.value is distinct from o.value;

  if p_id is null or cardinality(changed) > 0 then
    insert into public.equipment_edits (equipment_id, before, changed, edited_by, restored_from)
    values (saved_id, case when p_id is null then null else to_jsonb(was) end, changed, auth.uid(), p_restored_from);
  end if;

  return saved_id;
end;
$$;

create or replace function public.equipment_restore(p_edit uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  edit public.equipment_edits;
  fields jsonb;
begin
  if not public.can_edit_equipment() then
    raise exception 'Only administrators, org admins and mentors can change the equipment wiki.'
      using errcode = '42501';
  end if;
  select * into edit from public.equipment_edits where id = p_edit;
  if not found then
    raise exception 'That version is gone.' using errcode = 'P0002';
  end if;
  if edit.before is null then
    raise exception 'That was the product''s first version; hide it instead.' using errcode = '22023';
  end if;
  select jsonb_object_agg(key, value) into fields
    from jsonb_each(edit.before)
   where key = any (public.equipment_editable_fields());
  fields := fields || jsonb_build_object('hidden', edit.before ->> 'hidden_at' is not null);
  return public.equipment_save(edit.equipment_id, fields, p_edit);
end;
$$;
