import { useCallback, useEffect, useRef, useState } from 'react';
import { forgetKeptConversation } from '@/lib/chat/device-cache';
import type { ChatWriteResult } from '@/lib/chat/threads';
import { describeError, describeThrown, type Failure } from '@/lib/describe-error';
import { getSupabase } from '@/lib/supabase';

/**
 * Groups: the conversations with a name and more than two people in them.
 *
 * Separate from `threads.ts`, which already carries the list, the messages and
 * the direct half, because everything here is about a roster — who is in a
 * conversation, and how somebody gets in or out of one. A group and a pair
 * share a table, a screen and a row; they do not share a single one of the
 * rules below.
 *
 * ---------------------------------------------------------------------------
 * Three functions and one delete
 * ---------------------------------------------------------------------------
 * Creating a group, adding somebody to one and joining an event's group all
 * write a row for somebody other than the caller, so all three are database
 * functions and there is no insert grant on either thread table to go around
 * them. Leaving is the exception and is an ordinary delete: it writes the
 * caller's own row and nobody else's, so a policy can say it — own row, and
 * `group` threads only. See 20260918070000.
 *
 * ---------------------------------------------------------------------------
 * The roster is read from the table
 * ---------------------------------------------------------------------------
 * `chat_thread_members` is selectable by the thread's own members, so the
 * members screen reads it directly and puts names to the ids with
 * `useChatAuthors` — which is the view that can name a member who has left the
 * directory. There is no function for it because there is no privilege to
 * borrow: a member of the group may already see exactly these rows.
 *
 * It is also the one chat table deliberately left out of the realtime
 * publication. A roster on the wire is the membership list that 20260918030000
 * spent a paragraph keeping private, so somebody added to a group finds out on
 * their next list read, which is what the focus refetch is for.
 */

interface Result<T> {
  data: T | null;
  error: Failure | null;
}

/**
 * The two numbers the form has to know before it asks the database.
 *
 * They are `chat_group_cap()` and the `chat_threads.name` constraint, copied
 * here so a member finds out they have picked a fifty-first person while they
 * are picking rather than after they press the button. The database is still
 * the one that decides — this only stops the round trip that was going to be
 * refused.
 */
export const GROUP_CAP = 50;
export const GROUP_NAME_MAX = 60;

/**
 * What is wrong with a group somebody is part-way through describing, or null.
 *
 * Pure, and the sentence is the one the screen shows, so the button's disabled
 * state and the explanation under it cannot disagree about why. It says what to
 * do rather than what is missing: "Pick at least one member" and not "members
 * required".
 */
export function groupProblem(name: string, picked: readonly string[]): string | null {
  if (name.trim().length === 0) return 'Give the group a name.';
  if (name.trim().length > GROUP_NAME_MAX) {
    return `A group's name is ${GROUP_NAME_MAX} characters or fewer.`;
  }
  if (picked.length === 0) return 'Pick at least one member.';
  // The caller is on the roster too, which is why this is one fewer than the
  // cap and not the cap.
  if (picked.length > GROUP_CAP - 1) {
    return `A group holds ${GROUP_CAP} members, counting you.`;
  }
  return null;
}

/** Start a group. Returns the thread id, so the caller can go straight to it. */
export async function createGroup(
  name: string,
  memberIds: readonly string[],
): Promise<ChatWriteResult<string>> {
  const { data, error } = (await getSupabase().rpc('chat_create_group', {
    // Named `group_name` and `member_ids`, not `name` and `members`: inside
    // plpgsql a parameter called `name` is ambiguous against
    // `chat_threads.name`. See 20260918130000.
    group_name: name.trim(),
    member_ids: memberIds,
  })) as Result<string>;
  if (error) {
    return {
      ok: false,
      error: describeError(error, {
        attempt: 'The group was not started.',
        constraints: { chat_threads_name_check: 'A group needs a name of up to 60 characters.' },
      }),
    };
  }
  if (!data) return { ok: false, error: 'The group was not started.' };
  return { ok: true, value: data };
}

/** Bring one more member into a group the viewer is in. */
export async function addToGroup(
  threadId: string,
  memberId: string,
): Promise<ChatWriteResult<null>> {
  const { error } = await getSupabase().rpc('chat_add_to_group', {
    thread: threadId,
    new_member: memberId,
  });
  if (error) return { ok: false, error: describeError(error, 'They were not added.') };
  return { ok: true, value: null };
}

/**
 * What is wrong with a new name for a group, or null.
 *
 * The same bounds as starting one, plus the one rename adds: a name that is
 * the current one, after spaces are collapsed the way the database collapses
 * them, would be refused as "That is already the group's name", so the button
 * is not offered for it. Pure, and the sentence is the screen's.
 */
export function renameProblem(name: string, current: string | null): string | null {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (clean.length === 0) return 'Give the group a name.';
  if (clean.length > GROUP_NAME_MAX) {
    return `A group's name is ${GROUP_NAME_MAX} characters or fewer.`;
  }
  if (clean === current) return 'That is already the group’s name.';
  return null;
}

/**
 * Rename a group the viewer is in.
 *
 * ---------------------------------------------------------------------------
 * Anybody in it, and the conversation says who
 * ---------------------------------------------------------------------------
 * The owner's decisions, 2026-09-30: a group has no owner, so anybody in it
 * can rename it; an event's group keeps the event's name; and every change
 * leaves a line in the conversation — "Jan renamed the group to …" — that its
 * author cannot edit or take back. `chat_rename_group` writes the name and the
 * line together, and the line arrives over the realtime the conversation
 * already listens to. See 20260930020000.
 */
export async function renameGroup(threadId: string, name: string): Promise<ChatWriteResult<null>> {
  const { error } = await getSupabase().rpc('chat_rename_group', {
    // `group_thread` and `new_name`: a parameter called `name` is ambiguous
    // against chat_threads.name inside plpgsql. PostgREST sends these by name.
    group_thread: threadId,
    new_name: name.trim(),
  });
  if (error) return { ok: false, error: describeError(error, 'The group was not renamed.') };
  return { ok: true, value: null };
}

/**
 * Give a group a picture, change it, or take it away (null).
 *
 * The file goes up first, under the group's own folder in the private `chat`
 * bucket — `attachmentFolder('thread', id)`, where a photograph in its
 * messages goes — so the storage policies already there are the privacy: only
 * the group's members can upload there or read it. Then this names it. The
 * function checks the file is the caller's own and in that folder, and writes
 * the line that says who changed it. If it refuses, the caller takes the file
 * back out.
 */
export async function setGroupPicture(
  threadId: string,
  path: string | null,
): Promise<ChatWriteResult<null>> {
  const { error } = await getSupabase().rpc('chat_set_group_picture', {
    group_thread: threadId,
    picture_path: path,
  });
  if (error) {
    return {
      ok: false,
      error: describeError(
        error,
        path ? 'The picture was not changed.' : 'The picture was not taken away.',
      ),
    };
  }
  return { ok: true, value: null };
}

/**
 * Leave a group.
 *
 * An ordinary delete and not a function, because it writes the viewer's own
 * roster row. `member_id` is named even though the policy already restricts it
 * to the caller — the same explicitness as organization-follows: a delete whose
 * scope is only the policy is one policy change away from being a delete of
 * everybody.
 */
export async function leaveGroup(
  threadId: string,
  memberId: string,
): Promise<ChatWriteResult<null>> {
  const { error } = await getSupabase()
    .from('chat_thread_members')
    .delete()
    .eq('thread_id', threadId)
    .eq('member_id', memberId);
  if (error) return { ok: false, error: describeError(error, 'You are still in the group.') };
  // Its messages are not kept on this device any longer (waiting at most a moment).
  await forgetKeptConversation(threadId);
  return { ok: true, value: null };
}

/**
 * The group chat for an event, made on first use.
 *
 * One call for both "open it" and "join it" — the database returns the thread
 * whether the caller was already in it or has just been let in, so the button
 * does not have to know which it is doing and a double tap is harmless.
 */
export async function joinEventGroup(eventId: string): Promise<ChatWriteResult<string>> {
  const { data, error } = (await getSupabase().rpc('chat_join_event_group', {
    event: eventId,
  })) as Result<string>;
  if (error) return { ok: false, error: describeError(error, 'The group chat was not opened.') };
  if (!data) return { ok: false, error: 'The group chat was not opened.' };
  return { ok: true, value: data };
}

export interface ThreadRosterState {
  /** Member ids, oldest membership first. Empty while loading and on failure. */
  memberIds: string[];
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/** Who is in a thread. Visible to its own members and to nobody else. */
export function useThreadRoster(threadId: string | undefined): ThreadRosterState {
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    if (!threadId) {
      setMemberIds([]);
      setLoading(false);
      return;
    }
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    const aborted = () => controller.signal.aborted;

    try {
      const { data, error: failure } = (await getSupabase()
        .from('chat_thread_members')
        .select('member_id, joined_at')
        .eq('thread_id', threadId)
        // Oldest first, so the people who were there at the start are at the
        // top and somebody added this morning is not. The id breaks a tie:
        // two rows written in one transaction can share a timestamp, and a
        // roster that lists the same four people in a different order on every
        // read is a list nobody can scan.
        .order('joined_at')
        .order('member_id')
        .abortSignal(controller.signal)) as Result<{ member_id: string }[]>;
      if (aborted()) return;
      if (failure) {
        setMemberIds([]);
        setError(describeError(failure, 'Could not load who is in this group.'));
        setLoading(false);
        return;
      }
      setMemberIds((data ?? []).map((row) => row.member_id));
      setError(null);
      setLoading(false);
    } catch (e) {
      if (aborted()) return;
      setMemberIds([]);
      setError(describeThrown(e, 'Could not load who is in this group.'));
      setLoading(false);
    }
  }, [threadId]);

  useEffect(() => {
    void load();
    return () => {
      inFlight.current?.abort();
    };
  }, [load]);

  const reload = useCallback(() => {
    void load();
  }, [load]);

  return { memberIds, loading, error, reload };
}
