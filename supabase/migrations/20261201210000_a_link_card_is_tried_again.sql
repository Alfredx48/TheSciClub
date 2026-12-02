-- ============================================================================
-- A link with no card is tried once more, five minutes later
-- ============================================================================
-- The owner, 2026-12-01: Caleb's Amazon link (a.co/d/…) in Skin & pressure
-- sores showed no card. The page fetches fine now; when it was posted Amazon
-- refused or stalled, and link-preview asks only when words are written.
--
-- Every five minutes, `link_preview_retry` asks again about each standing
-- message and post with a link and no card that was written or edited in the
-- five minutes ending five minutes ago. The windows meet at whole minutes,
-- so each link falls in exactly one: tried once more, never again. A page
-- that still gives nothing stays a plain link, as before.
-- ============================================================================

create or replace function public.link_preview_retry(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  upto timestamptz := date_trunc('minute', p_now) - interval '5 minutes';
  since timestamptz := upto - interval '5 minutes';
  waiting record;
  asked integer := 0;
begin
  for waiting in
    select 'chat_messages' as from_table, m.id
      from public.chat_messages m
     where m.link_preview is null and m.removed_at is null
       and coalesce(m.edited_at, m.created_at) >= since
       and coalesce(m.edited_at, m.created_at) < upto
       and m.body ~* '(https?://|www\.)'
    union all
    select 'chat_posts', p.id
      from public.chat_posts p
     where p.link_preview is null and p.removed_at is null
       and coalesce(p.edited_at, p.created_at) >= since
       and coalesce(p.edited_at, p.created_at) < upto
       and p.body ~* '(https?://|www\.)'
  loop
    if public.link_preview_request(waiting.from_table, waiting.id) then
      asked := asked + 1;
    end if;
  end loop;
  return asked;
end;
$$;

comment on function public.link_preview_retry(timestamptz) is
  'Asks link-preview once more about links with no card written or edited 5–10 minutes ago. Run every five minutes by pg_cron.';

revoke all on function public.link_preview_retry(timestamptz) from public, anon, authenticated;
grant execute on function public.link_preview_retry(timestamptz) to service_role;

-- So the five-minute run reads its few minutes, not the whole table.
create index if not exists chat_messages_link_preview_retry
  on public.chat_messages ((coalesce(edited_at, created_at)))
  where link_preview is null and removed_at is null;
create index if not exists chat_posts_link_preview_retry
  on public.chat_posts ((coalesce(edited_at, created_at)))
  where link_preview is null and removed_at is null;

select cron.unschedule('link-preview-retry')
  where exists (select 1 from cron.job where jobname = 'link-preview-retry');
select cron.schedule('link-preview-retry', '*/5 * * * *', 'select public.link_preview_retry()');
