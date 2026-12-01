-- Undo 20261130210000: the change log's comments. The admin site's change log then shows no
-- comments and no box to write one. Chat messages that told of a comment stay.
drop function if exists public.admin_delete_change_comment(uuid);
drop function if exists public.admin_comment_on_change(text, text, text, text);
drop function if exists public.admin_change_log_comments();
drop table if exists public.change_log_comments;
