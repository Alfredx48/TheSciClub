import { useEffect, useState } from 'react';
import { getSupabase } from '@/lib/supabase';

/**
 * What somebody wrote when they asked for an invite ("How did you hear about
 * the club?"), for the admin pages (the owner, 2026-12-08: "show the note they
 * sent in admin so we know how they came to the club"; 20261208150000). Each
 * note comes with the invite that answered the request and the account it
 * belongs to, when there is one. Only administrators and the club's org
 * admins may read them.
 */

export interface RequestNote {
  inviteId: string | null;
  memberId: string | null;
  note: string;
  askedAt: string;
}

interface Row {
  invite_id: string | null;
  member_id: string | null;
  note: string;
  asked_at: string;
}

export interface RequestNotes {
  byMember: ReadonlyMap<string, string>;
  byInvite: ReadonlyMap<string, string>;
}

const NONE: RequestNotes = { byMember: new Map(), byInvite: new Map() };

/** The newest note wins for a member who asked more than once: the rows come newest first. */
export function indexNotes(notes: RequestNote[]): RequestNotes {
  const byMember = new Map<string, string>();
  const byInvite = new Map<string, string>();
  for (const n of notes) {
    if (n.memberId && !byMember.has(n.memberId)) byMember.set(n.memberId, n.note);
    if (n.inviteId && !byInvite.has(n.inviteId)) byInvite.set(n.inviteId, n.note);
  }
  return { byMember, byInvite };
}

/**
 * Every note, or one member's. A database without the function yet, or a
 * reader who may not see them, gets none: the pages read as they did.
 */
export async function fetchRequestNotes(memberId?: string): Promise<RequestNotes> {
  try {
    const { data, error } = (await getSupabase().rpc(
      'admin_invite_request_notes',
      memberId ? { p_member: memberId } : {},
    )) as { data: Row[] | null; error: unknown };
    if (error || !data) return NONE;
    return indexNotes(
      data.map((row) => ({
        inviteId: row.invite_id,
        memberId: row.member_id,
        note: row.note,
        askedAt: row.asked_at,
      })),
    );
  } catch {
    return NONE;
  }
}

export function useRequestNotes(memberId?: string): RequestNotes {
  const [notes, setNotes] = useState<RequestNotes>(NONE);
  useEffect(() => {
    let live = true;
    void fetchRequestNotes(memberId).then((found) => {
      if (live) setNotes(found);
    });
    return () => {
      live = false;
    };
  }, [memberId]);
  return notes;
}
