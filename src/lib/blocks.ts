import { useMemo } from 'react';
import { useAccount } from '@/lib/account';
import { resetAttachmentUrls } from '@/lib/chat/attachments';
import { forgetKeptConversations } from '@/lib/chat/device-cache';
import type { ChatWriteResult } from '@/lib/chat/threads';
import { describeError, describeThrown } from '@/lib/describe-error';
import { sessionRead } from '@/lib/session-read';
import { directoryChanged } from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';

/**
 * Blocking a member (20261022050000 to 20261022080000).
 *
 * The database does the hiding, both ways since 20261104203000, and the
 * refusing; this asks and reads back the blocker's own list. The blocked
 * member cannot read it, and is not told.
 */

/** What the blocked member sees when they try to message. Said by the database too. */
export const CANT_MESSAGE = "You can't message this member.";

/** What blocking does, said before it is done. Tested: it is a promise. */
export function blockExplainer(name: string): string[] {
  return [
    `You won't see ${name}'s posts, replies, messages, likes or reactions anywhere in the club, including rooms and groups you share, and ${name} won't see yours. Anything posted anonymously still shows, without a name.`,
    `Neither of you can message the other, and you drop out of each other's Peers. Nothing either of you does will notify the other.`,
    `${name} is not told. The club's administrators are, so they can look into it, and they still see what you write.`,
    'You can unblock them at any time from Me → Settings.',
  ];
}

const BLOCK_FAILED = { attempt: 'They were not blocked.' };
const UNBLOCK_FAILED = { attempt: 'They are still blocked.' };

export async function blockMember(memberId: string): Promise<ChatWriteResult<null>> {
  const { error } = await getSupabase().rpc('block_member', { member: memberId });
  if (error) return { ok: false, error: describeError(error, BLOCK_FAILED) };
  resetAttachmentUrls();
  // Conversations kept on this device may hold theirs: all of them go, before
  // the screen moves on (at most a moment: device-cache.ts).
  await forgetKeptConversations();
  directoryChanged();
  return { ok: true, value: null };
}

export async function unblockMember(memberId: string): Promise<ChatWriteResult<null>> {
  const { error } = await getSupabase().rpc('unblock_member', { member: memberId });
  if (error) return { ok: false, error: describeError(error, UNBLOCK_FAILED) };
  // Their messages are not in what this device kept (it was saved without
  // them), and a reopening reads only what changed since: all of it goes, so
  // the next opening reads them back. Unblocked by the other side while a
  // conversation is closed, nothing here hears it: a kept copy without their
  // messages lasts at most KEEP_FOR_MS (24 hours), or until more changed than
  // one read brings.
  await forgetKeptConversations();
  directoryChanged();
  return { ok: true, value: null };
}

export interface BlockedMember {
  memberId: string;
  blockedAt: string;
}

export interface MyBlocksState {
  /** Newest first. */
  blocked: BlockedMember[];
  ids: ReadonlySet<string>;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

interface BlockRow {
  blocked_id: string;
  created_at: string;
}

const NONE: BlockedMember[] = [];

/** Read once and shared by every screen (session-read.ts). */
const useBlocksRead = sessionRead<BlockedMember[]>(async (memberId, signal) => {
  try {
    const { data, error } = await getSupabase()
      .from('member_blocks')
      .select('blocked_id, created_at')
      .eq('blocker_id', memberId)
      .order('created_at', { ascending: false })
      .abortSignal(signal)
      .overrideTypes<BlockRow[], { merge: false }>();
    if (error)
      return { value: null, error: describeError(error, 'Could not read who you have blocked.') };
    return {
      value: data.map((r) => ({ memberId: r.blocked_id, blockedAt: r.created_at })),
      error: null,
    };
  } catch (e) {
    return { value: null, error: describeThrown(e, 'Could not read who you have blocked.') };
  }
}, NONE);

/** The members the viewer has blocked. */
export function useMyBlocks(): MyBlocksState {
  const account = useAccount();
  const memberId = account.status === 'member' ? account.userId : null;
  const { value: blocked, loading, error, reload } = useBlocksRead(memberId);
  const ids = useMemo(() => new Set(blocked.map((b) => b.memberId)), [blocked]);
  return { blocked, ids, loading, error, reload };
}
