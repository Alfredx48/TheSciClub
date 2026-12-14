import { useCallback, useEffect, useState } from 'react';
import { useAccount } from '@/lib/account';
import type { ChatWriteResult } from '@/lib/chat/threads';
import type { ChatReport, ReportedProfile } from '@/lib/chat/types';
import { describeError, describeThrown, type Failure } from '@/lib/describe-error';
import { sessionRead } from '@/lib/session-read';
import { getSupabase } from '@/lib/supabase';

/**
 * Reporting: one post, or one message, handed to the administrators.
 *
 * Nothing else about a conversation is disclosed, and that sentence is the
 * whole design — here as much as in 20260918150000. The two halves of this
 * file never meet: a member writes reports and can read back three columns of
 * their own; an administrator reads all of them through a definer function and
 * can never reach the table.
 *
 * ---------------------------------------------------------------------------
 * Why the reporter's read has no `.eq('reporter_id', …)` on it
 * ---------------------------------------------------------------------------
 * Every other read in this feature names the filter its policy already
 * applies, for the reason organization-follows.ts gives: a read that means
 * "mine" should say so, so a later policy change cannot quietly widen it.
 *
 * It cannot be done here, and the reason is the point rather than an
 * inconvenience. `chat_reports` grants select on `(id, post_id, message_id)`
 * and nothing else, and PostgREST turns `.eq('reporter_id', …)` into a `where`
 * on a column this role may not read — which is `permission denied`, not a
 * filter. The select policy is `reporter_id = auth.uid()` and is the only
 * thing scoping this. Widening that policy would widen this read; the
 * probe's step 11 is what would catch it.
 */

interface Result<T> {
  data: T | null;
  error: Failure | null;
}

/**
 * How long a note can be, matching the column's check constraint.
 *
 * Copied here so somebody dictating finds out while they are typing rather
 * than when the round trip comes back refused. The database still decides.
 */
export const REPORT_NOTE_MAX = 500;

/** What is wrong with a note somebody has typed, or null. Pure. */
export function reportNoteProblem(note: string): string | null {
  if (note.trim().length > REPORT_NOTE_MAX) {
    return `A note is ${REPORT_NOTE_MAX} characters or fewer.`;
  }
  return null;
}

/**
 * What the sheet says before anybody presses anything.
 *
 * The one place this sentence is written, so a room and a conversation cannot
 * drift into promising different things. Pure, and tested, because it is a
 * promise about what the club does with somebody's words and the screen must
 * not be the only copy of it.
 *
 * The two differ in their middle clause and they have to: a report about a
 * post carries `topic_id` and `room_id`, so an administrator can open the
 * topic — which discloses nothing, because a room is readable by every member
 * including them. A report about a message carries no thread id at all and
 * there is no way back into the conversation from it. Saying "nothing else in
 * this conversation" about a room post would be true and misleading; saying it
 * about a message is the whole of what was promised.
 */
export function reportPreamble(kind: 'post' | 'message' | 'profile'): string {
  if (kind === 'profile') {
    return "This profile's name, @username, photograph and what the member wrote on it, as they are now, go to the club's administrators, with your name. Changing the profile later does not remove them. The member is not told.";
  }
  if (kind === 'post') {
    return "This post or reply, who wrote it and when go to the club's administrators, with your name, and they can open where it was written. The person is not told.";
  }
  return "This message, who wrote it and when go to the club's administrators, with your name. Nothing else in this conversation does. The person is not told.";
}

/**
 * The function refuses in its own sentences — your own message, one you
 * cannot see — and those pass through. What is left is the row: one report
 * per member per post (the unique index) and the note's length.
 */
const REPORT_REFUSALS = {
  attempt: 'Your report was not sent.',
  duplicate: 'You have already reported that.',
  constraints: { chat_reports_note_check: 'A note is up to 500 characters.' },
};

/** Hand one room post over. The database decides; this only asks. */
export async function reportPost(postId: string, note: string): Promise<ChatWriteResult<null>> {
  const { error } = await getSupabase().rpc('chat_report_post', {
    post: postId,
    // `report_note` and not `note`: inside plpgsql a parameter with a column's
    // name is ambiguous against that column, and the function writes
    // chat_reports.note. PostgREST sends arguments by name, so this is the
    // name. See 20260918150000.
    report_note: note.trim(),
  });
  if (error) return { ok: false, error: describeError(error, REPORT_REFUSALS) };
  return { ok: true, value: null };
}

/** Hand one message over. Nothing else in the conversation goes with it. */
export async function reportMessage(
  messageId: string,
  note: string,
): Promise<ChatWriteResult<null>> {
  const { error } = await getSupabase().rpc('chat_report_message', {
    message: messageId,
    report_note: note.trim(),
  });
  if (error) return { ok: false, error: describeError(error, REPORT_REFUSALS) };
  return { ok: true, value: null };
}

/** Hand one member's profile over, as it is now (20261022130000). */
export async function reportMember(memberId: string, note: string): Promise<ChatWriteResult<null>> {
  const { error } = await getSupabase().rpc('report_member', {
    member: memberId,
    report_note: note.trim(),
  });
  if (error) return { ok: false, error: describeError(error, REPORT_REFUSALS) };
  return { ok: true, value: null };
}

export interface MyReportsState {
  /** Posts this member has already reported. */
  postIds: Set<string>;
  /** Messages this member has already reported. */
  messageIds: Set<string>;
  /** Members whose profile this member has already reported. */
  memberIds: Set<string>;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/**
 * What the viewer has already reported, so the control reads "Reported".
 *
 * Two id sets and nothing else, which is all three granted columns can say.
 * A failure leaves both empty and the control reads "Report" again — which is
 * the right way round: the database refuses a second report with
 * `on conflict do nothing`, so the worst case is somebody pressing it twice
 * and nothing happening, rather than somebody unable to report at all because
 * a read failed.
 */
export function useMyReports(): MyReportsState {
  const account = useAccount();
  const memberId = account.status === 'member' ? account.userId : null;
  const { value, loading, error, reload } = useReportsRead(memberId);
  return { ...value, loading, error, reload };
}

interface Reported {
  postIds: Set<string>;
  messageIds: Set<string>;
  memberIds: Set<string>;
}

const NOTHING_REPORTED: Reported = {
  postIds: new Set(),
  messageIds: new Set(),
  memberIds: new Set(),
};

const ids = (values: (string | null)[]) =>
  new Set(values.filter((id): id is string => id !== null));

/** Read once and shared by every screen (session-read.ts). */
const useReportsRead = sessionRead<Reported>(async (_memberId, signal) => {
  try {
    // See the header: no .eq() here, and the reason is not laziness.
    const { data, error } = (await getSupabase()
      .from('chat_reports')
      .select('post_id, message_id, profile_id')
      .abortSignal(signal)) as Result<
      { post_id: string | null; message_id: string | null; profile_id: string | null }[]
    >;
    if (error)
      return { value: null, error: describeError(error, 'Could not read what you have reported.') };
    const rows = data ?? [];
    return {
      value: {
        postIds: ids(rows.map((r) => r.post_id)),
        messageIds: ids(rows.map((r) => r.message_id)),
        memberIds: ids(rows.map((r) => r.profile_id)),
      },
      error: null,
    };
  } catch (e) {
    return { value: null, error: describeThrown(e, 'Could not read what you have reported.') };
  }
}, NOTHING_REPORTED);

interface ReportRow {
  id: string;
  kind: string;
  context_kind: string;
  post_id: string | null;
  message_id: string | null;
  body_snapshot: string;
  attachments: string[] | null;
  profile_snapshot: Record<string, unknown> | null;
  profile_photo_path: string | null;
  written_at: string;
  place: string;
  topic_id: string | null;
  room_id: string | null;
  note: string | null;
  created_at: string;
  reporter_id: string | null;
  reporter_name: string | null;
  /** Absent from a database before 20261118190000. */
  raised_by_votes?: boolean;
  reported_author_id: string | null;
  reported_author_name: string | null;
  report_count: number;
  already_removed: boolean;
  resolved_at: string | null;
  resolved_by: string | null;
  resolved_by_name: string | null;
  resolution: string | null;
}

export interface AdminReportsState {
  /** Open reports first, newest first within each half. */
  reports: ChatReport[];
  /** How many are still open — the number in the tab's label. */
  openCount: number;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/**
 * Every report, for an administrator.
 *
 * Gated on `isAdmin` here as well as in `admin_chat_reports()`, which is not a
 * second permission check — the function's own `is_admin()` is the whole of
 * that. It is so that an ordinary member who reaches /admin for the half-second
 * before the redirect does not fire a call that will be refused and light up
 * the screen with its refusal.
 */
export function useAdminReports(): AdminReportsState {
  const account = useAccount();
  const admin = account.status === 'member' && account.isAdmin;

  const [reports, setReports] = useState<ChatReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!admin) {
      setReports([]);
      setLoading(false);
      return;
    }
    try {
      const { data, error: failure } = (await getSupabase().rpc('admin_chat_reports')) as Result<
        ReportRow[]
      >;
      if (failure) {
        setReports([]);
        setError(describeError(failure, 'Could not read the reports.'));
        setLoading(false);
        return;
      }
      setReports((data ?? []).map(toReport));
      setError(null);
      setLoading(false);
    } catch (e) {
      setError(describeThrown(e, 'Could not read the reports.'));
      setLoading(false);
    }
  }, [admin]);

  useEffect(() => {
    void load();
  }, [load]);

  const reload = useCallback(() => {
    void load();
  }, [load]);

  return {
    reports,
    // Blocks wait for no decision, so they are not counted as waiting.
    openCount: reports.filter((r) => r.resolvedAt === null && r.kind !== 'block').length,
    loading,
    error,
    reload,
  };
}

function toReport(row: ReportRow): ChatReport {
  return {
    id: row.id,
    kind:
      row.kind === 'post'
        ? 'post'
        : row.kind === 'block'
          ? 'block'
          : row.kind === 'profile'
            ? 'profile'
            : 'message',
    // 'direct' is the value that takes a control away, so an unknown one —
    // a database ahead of or behind this file — errs towards offering it.
    contextKind:
      row.context_kind === 'direct'
        ? 'direct'
        : row.context_kind === 'group'
          ? 'group'
          : row.context_kind === 'member'
            ? 'member'
            : row.context_kind === 'profile'
              ? 'profile'
              : 'room',
    postId: row.post_id,
    messageId: row.message_id,
    bodySnapshot: row.body_snapshot,
    attachments: row.attachments ?? [],
    profile: row.kind === 'profile' ? toProfile(row.profile_snapshot) : null,
    profilePhotoPath: row.profile_photo_path,
    writtenAt: row.written_at,
    place: row.place,
    topicId: row.topic_id,
    roomId: row.room_id,
    note: row.note,
    createdAt: row.created_at,
    reporterId: row.reporter_id,
    reporterName: row.reporter_name,
    raisedByVotes: row.raised_by_votes === true,
    reportedAuthorId: row.reported_author_id,
    reportedAuthorName: row.reported_author_name,
    reportCount: row.report_count,
    alreadyRemoved: row.already_removed,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
    resolvedByName: row.resolved_by_name,
    resolution: row.resolution,
  };
}

/** The copy's own keys are snake_case jsonb; anything missing is simply absent. */
export function toProfile(copy: Record<string, unknown> | null): ReportedProfile {
  const text = (key: string): string | null => {
    const value = copy?.[key];
    return typeof value === 'string' && value !== '' ? value : null;
  };
  const list = (key: string): string[] => {
    const value = copy?.[key];
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  };
  return {
    displayName: text('display_name') ?? 'Unnamed',
    username: text('username'),
    photoAlt: text('photo_alt'),
    bio: text('bio'),
    howInjured: text('how_injured'),
    detail: text('detail'),
    sportsEquipment: text('sports_equipment'),
    grants: text('grants'),
    fieldOfWork: text('field_of_work'),
    interests: list('interests'),
    topics: list('topics'),
    selfCare: list('self_care'),
  };
}

/**
 * Close a report off with what was decided.
 *
 * The sentence is required by the database, not by this — see
 * 20260918160000. Resolving one that is already resolved is a quiet no-op
 * there, so a double tap costs nothing.
 */
export async function resolveReport(
  reportId: string,
  resolution: string,
): Promise<ChatWriteResult<null>> {
  const { error } = await getSupabase().rpc('admin_resolve_chat_report', {
    report: reportId,
    // `report_resolution`, for the reason `report_note` is: `resolution` is a
    // column on the table the function writes.
    report_resolution: resolution.trim(),
  });
  if (error) {
    return {
      ok: false,
      error: describeError(error, {
        attempt: 'The report was not resolved.',
        constraints: { chat_reports_resolution_check: 'A resolution is up to 500 characters.' },
      }),
    };
  }
  return { ok: true, value: null };
}
