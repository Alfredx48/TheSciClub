-- ============================================================================
-- The request-log copy starts where it left off
-- ============================================================================
-- copy-request-logs (20261122040000) asked Supabase's logs for the last 40
-- minutes every 30, so a quarter of every read was rows already copied, read
-- again (the logs bill by what a query reads; Log Query was over its plan)
-- and handed to the database again to be refused by id. And it read the logs
-- before anything checked who was asking: it is deployed without a sign-in
-- check (the caller is the database), so any POST to it made a full read.
--
-- public.request_logs_copied_through(secret) answers when the newest copied
-- request was made, with the same vault secret store_request_logs checks.
-- The function now asks it first: a wrong secret ends there, before the logs
-- are read, and the read starts five minutes before that moment (a request
-- written to the logs a little late is still caught), never further back than
-- the 40 minutes it read before. One index lookup (request_log_at_idx).
--
-- Apply before deploying copy-request-logs. Restore the previous function
-- deployment before running supabase/undo/20261213150000.sql.
-- ============================================================================

create or replace function public.request_logs_copied_through(p_secret text)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_secret is null or p_secret is distinct from (
    select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'request_logs_secret'
  ) then
    raise exception 'Not the request-log copy.' using errcode = '42501';
  end if;
  return (select max(r.at) from public.request_log r);
end;
$$;

revoke all on function public.request_logs_copied_through(text) from public, anon, authenticated;
grant execute on function public.request_logs_copied_through(text) to service_role;
