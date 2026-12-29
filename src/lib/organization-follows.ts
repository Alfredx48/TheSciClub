import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useAccount } from '@/lib/account';
import { useAnnounce } from '@/lib/announce';

import { describeError, describeThrown } from '@/lib/describe-error';
import { useKeptRead, useTabReadVersion } from '@/lib/kept-reads';
import { onCalendarChanged, onForgetSharedReads, onMembershipChanged } from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';

/**
 * Which organizations the viewer follows.
 *
 * ---------------------------------------------------------------------------
 * The filter is not optional, even though it looks like it is
 * ---------------------------------------------------------------------------
 * `organization_follows` has one select policy and it is `member_id =
 * auth.uid()`, so an unfiltered read genuinely does return only the viewer's
 * rows. The `.eq('member_id', …)` below is therefore not load-bearing today —
 * it is here because the mirror of this has bitten twice, most recently on
 * `member_strikes`, where a second policy for administrators was ORed in and an
 * unfiltered select started returning the whole club's rows to whoever had it.
 * A screen that means "mine" should say so, so that adding a policy later
 * cannot quietly change what this returns.
 *
 * See supabase/tests/organization-follows.sql step 6, which is the one that
 * matters: who a member follows is a statement about them that they did not
 * make to the room.
 *
 * ---------------------------------------------------------------------------
 * Following is an upsert and unfollowing is a delete
 * ---------------------------------------------------------------------------
 * The row's existence is the whole fact — there is no status column, the way
 * `event_dismissals` has none. The compound primary key makes the insert
 * idempotent, so neither caller has to know whether the viewer already follows
 * this one, which matters because the button can be pressed twice before the
 * first write lands.
 */

export interface FollowsState {
  /** Organization ids the viewer follows. Empty while loading. */
  following: Set<string>;
  /** Those the viewer has asked to join, which approve first (20261031010000). */
  requested: Set<string>;
  loading: boolean;
  unavailable?: boolean;
  error: string | null;
  /** Follow or unfollow, whichever the current state is not; or take back a request. */
  toggle: (organizationId: string) => void;
}

type Snapshot = Omit<FollowsState, 'toggle'>;
const empty: Snapshot = { following: new Set(), requested: new Set(), loading: true, error: null };
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function notify() {
  for (const listener of listeners) listener();
}

// One session for all screens. Identity, not just user id, fences late answers
// even if the same person signs back in.
function createSession(id: string) {
  return {
    id,
    value: empty,
    until: 0,
    loaded: false,
    revision: 0,
    read: null as AbortController | null,
    saving: new Set<string>(),
    changedDuringRead: new Set<string>(),
  };
}
type Session = ReturnType<typeof createSession>;
let current: Session | undefined;
let reset = 0;
function clear() {
  current?.read?.abort();
  current = undefined;
  reset++;
  notify();
}
onForgetSharedReads(clear);

function invalidate() {
  if (!current) return;
  current.until = 0;
  if (current.read) {
    current.read.abort();
    current.read = null;
    if (listeners.size) void load(current);
  }
}
onCalendarChanged(invalidate);
onMembershipChanged(invalidate);

async function load(s: Session, landed?: () => void, force = false) {
  if (s.read && !force) return;
  s.read?.abort();
  const controller = new AbortController();
  s.read = controller;
  s.changedDuringRead = new Set(s.saving);
  const started = Date.now();
  async function ids(table: 'organization_follows' | 'organization_join_requests') {
    const { data, error } = await getSupabase()
      .from(table)
      .select('organization_id')
      .eq('member_id', s.id)
      .abortSignal(controller.signal);
    if (error) throw error;
    return new Set(data.map((row) => row.organization_id as string));
  }
  try {
    const [following, requested] = await Promise.all([
      ids('organization_follows'),
      ids('organization_join_requests'),
    ]);
    if (current !== s || s.read !== controller) return;
    // The read may have started before a local write committed. Merge the
    // affected rows from the optimistic state (or its rollback).
    for (const id of s.changedDuringRead) {
      if (s.value.following.has(id)) following.add(id);
      else following.delete(id);
      if (s.value.requested.has(id)) requested.add(id);
      else requested.delete(id);
    }
    s.value = { following, requested, loading: false, error: null };
    s.revision++;
    s.loaded = true;
    s.until = started + 30_000;
    landed?.();
  } catch {
    if (current !== s || s.read !== controller) return;
    controller.abort();
    s.until = 0;
    s.value = {
      ...s.value,
      loading: false,
      error: 'Could not check your organizations. Reopen this screen to try again.',
    };
  } finally {
    if (s.read === controller) {
      s.read = null;
      if (current === s) notify();
    }
  }
}

function change(s: Session, id: string, joined: boolean, asked: boolean) {
  const following = new Set(s.value.following);
  const requested = new Set(s.value.requested);
  if (joined) following.add(id);
  else following.delete(id);
  if (asked) requested.add(id);
  else requested.delete(id);
  s.value = { ...s.value, following, requested };
  notify();
}

async function toggle(
  s: Session,
  id: string,
  announce: (message: string) => void,
  report: (message: string | null) => void,
) {
  if (current !== s || s.saving.has(id)) return;
  if (!s.loaded) {
    announce('Checking your organizations. Please try again.');
    void load(s);
    return;
  }
  const joined = s.value.following.has(id);
  const asked = s.value.requested.has(id);
  const leave = joined || asked;
  if (s.read) s.changedDuringRead.add(id);
  s.saving.add(id);
  report(null);
  change(s, id, !leave, false);
  const fallback = asked
    ? 'Your request still stands.'
    : joined
      ? 'You are still a member.'
      : 'You did not join.';
  function rollback(message: string) {
    change(s, id, joined, asked);
    report(message);
    announce(message);
  }
  try {
    const result = await getSupabase().rpc(leave ? 'leave_organization' : 'join_organization', {
      p_organization: id,
    });
    if (current !== s) return;
    if (result.error) {
      rollback(describeError(result.error, fallback));
      return;
    }
    const pending = !leave && result.data === 'requested';
    if (pending) change(s, id, false, true);
    announce(
      asked
        ? 'You took back your request.'
        : joined
          ? 'You left the organization.'
          : pending
            ? 'You asked to join. Its org admins will decide.'
            : 'You joined the organization.',
    );
  } catch (e) {
    if (current !== s) return;
    rollback(describeThrown(e, fallback));
  } finally {
    s.saving.delete(id);
  }
}

function reconnect() {
  if (!current) return;
  current.until = -1;
  if (listeners.size && document.visibilityState === 'visible') void load(current, undefined, true);
}
if (typeof window !== 'undefined') window.addEventListener('online', reconnect);

export function useOrganizationFollows(): FollowsState {
  const account = useAccount();
  const announce = useAnnounce();
  const id = account.status === 'member' ? account.userId : null;
  const [failure, setFailure] = useState<{
    session: Session;
    revision: number;
    message: string;
  } | null>(null);
  const generation = useSyncExternalStore(subscribe, () => reset);
  const snapshot = useSyncExternalStore(subscribe, () =>
    current?.id === id ? current.value : empty,
  );
  const session = current?.id === id ? current : undefined;
  const kept = useKeptRead();
  const version = useTabReadVersion();
  const visibleVersion = useRef<number | null>(null);
  useEffect(
    () => () => {
      visibleVersion.current = null;
    },
    [],
  );
  useEffect(() => {
    const refresh = visibleVersion.current !== null && visibleVersion.current !== version;
    visibleVersion.current = version;
    if (!id) {
      if (current) clear();
      return;
    }
    if (generation !== reset) return;
    if (current?.id !== id) {
      current?.read?.abort();
      current = createSession(id);
      notify();
    }
    if (!refresh && current.until > 0 && (Date.now() < current.until || kept.fresh(id))) return;
    // The online event also bumps the tab version. Share the restart
    // already made by reconnect in that case.
    void load(current, kept.start(id), refresh && current.until !== -1);
  }, [id, kept, version, generation]);
  return {
    ...snapshot,
    unavailable: !session?.loaded,
    error:
      snapshot.error ??
      (failure && failure.session === session && failure.revision === session.revision
        ? failure.message
        : null),
    toggle: (org) => {
      if (session)
        void toggle(session, org, announce, (message) => {
          setFailure(message ? { session, revision: session.revision, message } : null);
        });
    },
  };
}
