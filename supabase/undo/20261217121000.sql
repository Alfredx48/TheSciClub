-- Inline the existing actor check only for message rows. This avoids entering
-- another security-definer function for every recipient. Preserve the direct
-- thread check, the other event branches, grants and per-function settings.
do $migration$
declare
  src text := pg_get_functiondef('private.live_update_send()'::regprocedure);
  target constant text := $old$(new.author_id is null or new.author_id = m.id or not exists (
         select 1 from public.member_blocks blocked
          where (blocked.blocker_id = m.id and blocked.blocked_id = new.author_id)
             or (blocked.blocker_id = new.author_id and blocked.blocked_id = m.id and not m.is_admin)
       ))$old$;
  replacement constant text := $new$private.live_member_sees_actor(m.id, m.is_admin, new.author_id)$new$;
begin
  if array_length(string_to_array(src, target), 1) is distinct from 2 then
    raise exception 'Expected exactly one message visibility predicate';
  end if;
  execute replace(src, target, replacement);
end;
$migration$;
