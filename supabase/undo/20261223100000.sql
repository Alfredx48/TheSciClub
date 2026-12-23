-- Undoes 20261223100000 (and the facts 20261223110000 filled in). What members added is deleted.
drop policy if exists "a member uploads a picture of equipment" on storage.objects;
drop function if exists public.admin_settle_equipment_report(uuid, boolean);
drop function if exists public.admin_reported_equipment();
drop function if exists public.report_organization_equipment(uuid, text);
drop function if exists public.remove_organization_equipment(uuid);
drop function if exists public.save_organization_equipment(uuid, uuid, text, text, text, text, text, jsonb);
drop function if exists public.save_organization_details(uuid, text, text, text, jsonb, text[], text, text, text);
drop function if exists public.organization_extras(uuid);
drop function if exists public.equipment_photo_is_writable(text);
drop table if exists public.organization_equipment_reports;
drop table if exists public.organization_equipment;
drop table if exists public.organization_details;
notify pgrst, 'reload schema';
