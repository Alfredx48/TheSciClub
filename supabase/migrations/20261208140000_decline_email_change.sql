-- "This was not me" in the email that adds or changes an address (the owner,
-- 2026-12-08: "The email should have a button, "tap to confirm" or "This was
-- not me", we need an option in case somebody is trying to use someone elses
-- e-mail").
--
-- The link in that email carries the same token hash as its confirm button, so
-- whoever holds the email can cancel the waiting address: the account keeps
-- the email it had (or none), and the confirm link stops working. Nothing else
-- on the account changes. Anybody may call it, signed in or not: the hash is
-- the proof, and it is 56 hex characters only that inbox has seen.
create or replace function public.decline_email_change(p_token_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  if p_token_hash is null or length(p_token_hash) < 20 then
    return false;
  end if;

  select u.id into v_user
  from auth.users u
  where coalesce(u.email_change, '') <> ''
    and (u.email_change_token_new = p_token_hash or u.email_change_token_current = p_token_hash)
  limit 1;

  if v_user is null then
    return false;
  end if;

  update auth.users
  set email_change = '',
      email_change_token_new = '',
      email_change_token_current = '',
      email_change_confirm_status = 0,
      email_change_sent_at = null
  where id = v_user;

  delete from auth.one_time_tokens
  where user_id = v_user
    and token_type in ('email_change_token_new', 'email_change_token_current');

  return true;
end;
$$;

revoke all on function public.decline_email_change(text) from public;
grant execute on function public.decline_email_change(text) to anon, authenticated;
