-- Undo 20261229213000: pages, their history and @names go with it.
-- username_available as in 20261211000000.
drop trigger if exists members_username_not_an_organizations on public.members;
drop trigger if exists organization_gets_a_handle on public.organizations;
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
     );
$$;
drop function if exists private.members_username_not_an_organizations();
drop function if exists private.organization_gets_a_handle();
drop function if exists public.set_organization_handle(uuid, text);
drop function if exists public.organization_page_history(uuid);
drop function if exists public.save_organization_page(uuid, jsonb, timestamptz);
drop function if exists private.check_organization_page(jsonb);
drop function if exists private.handle_from_name(text);
drop function if exists private.fitted_words(text[], integer);
drop function if exists private.handle_is_free(text);
drop table if exists public.organization_handles;
drop table if exists public.organization_page_versions;
drop table if exists public.organization_pages;
