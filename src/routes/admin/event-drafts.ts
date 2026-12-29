import { describeError, type Failure } from '@/lib/describe-error';
import { getSupabase } from '@/lib/supabase';

/**
 * Events as their organizations' own calendars have them, before members see any of it
 * (`event_drafts`, 20261229200000). Written by jobs/event-ingest/drafts; reviewed on Admin → New
 * events.
 */

export interface DraftFields {
  title: string;
  description?: string | null;
  start_time: string;
  end_time?: string | null;
  location?: string | null;
  registration_url?: string | null;
  url?: string | null;
  /** The organizer's own page about the program. */
  program_page?: string | null;
  host_name?: string | null;
  status?: 'on' | 'closed' | 'cancelled';
  members_only?: boolean;
}

export type DraftField = 'title' | 'start_time' | 'end_time' | 'location' | 'registration_url';

export interface Correction {
  value: string | null;
  by: 'agent' | 'person';
  why: string | null;
}

export interface EventDraft {
  id: string;
  source: string;
  said: DraftFields;
  /** `said` with the corrections over it. */
  now: DraftFields;
  corrections: Partial<Record<string, Correction>>;
  checked_at: string | null;
  check_result: { verdict: 'right' | 'corrected' | 'unsure'; note: string; sources: number } | null;
  same_as: string | null;
  match: 'copy' | 'maybe' | 'different' | null;
  missing_since: string | null;
  first_seen_at: string;
  changed_at: string;
  approved: boolean;
  /** The import put it on the calendar. */
  published?: boolean;
  /** The event members see today, when there is one. */
  event: (DraftFields & { id: string }) | null;
}

export type DraftPart = 'look' | 'new' | 'changed' | 'missing' | 'copies' | 'approved';

/** The one part of the tab a draft is under: what needs a person first. */
export function draftPart(draft: EventDraft): DraftPart {
  if (draft.approved) return 'approved';
  if (draft.missing_since) return 'missing';
  if (draft.match === 'copy') return 'copies';
  if (!draft.checked_at || draft.match === 'maybe' || draft.check_result?.verdict === 'unsure')
    return 'look';
  return Date.parse(draft.changed_at) > Date.parse(draft.first_seen_at) ? 'changed' : 'new';
}

/** The same place, whether or not one has the ZIP, the state or a comma the other lacks. */
export function samePlace(a?: string | null, b?: string | null): boolean {
  const plain = (place?: string | null) =>
    (place ?? '')
      .toLowerCase()
      .replace(/\b(usa|ca)\b|\b\d{5}(-\d{4})?$/g, ' ')
      .replace(/\b\d{5}(-\d{4})?\s*,?\s*$/, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  return plain(a) === plain(b);
}

const CLOCK = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  weekday: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

/**
 * The dates of one program, as one thing to look at: same source, name, weekday, hours, place and
 * state, and the same answer from the agent (its note names the date, so the words differ).
 */
export function groupDrafts(drafts: readonly EventDraft[]): EventDraft[][] {
  const groups = new Map<string, EventDraft[]>();
  for (const draft of drafts) {
    const { now } = draft;
    const clock = (at?: string | null) => (at ? CLOCK.format(new Date(at)) : '');
    const key = JSON.stringify([
      draft.source,
      now.title,
      clock(now.start_time),
      clock(now.end_time),
      now.location ?? '',
      now.status ?? 'on',
      draft.match,
      Boolean(draft.checked_at),
      draft.check_result?.verdict,
      Object.entries(draft.corrections).map(([field, c]) => [field, c?.by]),
    ]);
    const group = groups.get(key);
    if (group) group.push(draft);
    else groups.set(key, [draft]);
  }
  return [...groups.values()];
}

type Done = { ok: true } | { ok: false; error: string };

async function run(call: PromiseLike<{ error: Failure | null }>, attempt: string): Promise<Done> {
  const { error } = await call;
  return error ? { ok: false, error: describeError(error, { attempt }) } : { ok: true };
}

export async function fetchEventDrafts(): Promise<
  { ok: true; drafts: EventDraft[] } | { ok: false; error: string }
> {
  const { data, error } = (await getSupabase().rpc('admin_event_drafts')) as {
    data: EventDraft[] | null;
    error: Failure | null;
  };
  if (error) {
    return {
      ok: false,
      error: describeError(error, { attempt: 'The new events could not be read.' }),
    };
  }
  return { ok: true, drafts: data ?? [] };
}

export interface Finding {
  what: string;
  when: string;
  why: string;
}

/** What the agent found when it last compared a source with all that was read from it. */
export interface ListCheck {
  source: string;
  checked_at: string;
  /** On the source, and not read. */
  missing: Finding[];
  /** Read, and not on the source. */
  extra: Finding[];
}

export async function fetchListChecks(): Promise<
  { ok: true; checks: ListCheck[] } | { ok: false; error: string }
> {
  const { data, error } = (await getSupabase().rpc('admin_event_list_checks')) as {
    data: ListCheck[] | null;
    error: Failure | null;
  };
  if (error) {
    const attempt = 'What the import may have missed could not be read.';
    return { ok: false, error: describeError(error, { attempt }) };
  }
  return { ok: true, checks: data ?? [] };
}

export const approveDrafts = (drafts: string[], approved: boolean) =>
  run(
    getSupabase().rpc('admin_approve_event_drafts', { drafts, approved }),
    'The approval was not saved.',
  );

/** A time is typed as Pacific ("2027-01-02T15:00") and kept as that instant. */
export const correctDraft = (draft: string, field: string, value: string | null, reason: string) =>
  run(
    getSupabase().rpc('admin_correct_event_draft', {
      draft,
      field,
      value:
        value && (field === 'start_time' || field === 'end_time')
          ? `${value.replace('T', ' ')} America/Los_Angeles`
          : value,
      reason,
    }),
    'The correction was not saved.',
  );

export const matchDraft = (draft: string, same: boolean) =>
  run(getSupabase().rpc('admin_match_event_draft', { draft, same }), 'That was not saved.');
