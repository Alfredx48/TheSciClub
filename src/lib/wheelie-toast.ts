import { useSyncExternalStore } from 'react';
import { getSupabase } from '@/lib/supabase';

/**
 * "+30 Wheelie points" over the Me tab for a few seconds, right after the
 * member did something that earns them (the owner, 2026-12-03: "Could help
 * educate people to complete the actions we want them to complete"). A tap
 * opens Me › History, where every point is listed (components/wheelie-toast.tsx).
 *
 * The points are counted by the database (private.wheelie_ledger,
 * 20261203150000), once a night and when History opens, so the toast says
 * what the ledger will count for the action, not a total read back. The
 * numbers are the ledger's: change one, change both (and the How Wheelie
 * points work page, routes/wheelies/page.tsx).
 *
 * Votes and reactions given (a point each) say nothing: a toast on every
 * upvote would be noise. Points that come from others (upvotes, replies) or
 * from the calendar (streaks) are not the member's action at that moment.
 */
export const WHEELIE_POINTS = {
  question: 10,
  /** On top of a question's 10. */
  firstQuestion: 50,
  post: 10,
  reply: 5,
  going: 30,
  checkIn: 100,
  review: 100,
  /** Each part of the profile filled in. */
  profilePart: 10,
} as const;

export interface Earned {
  points: number;
  /** "for replying": follows "+5 Wheelie points". */
  why: string;
  /** Changes with every earning, so a second one starts the clock again. */
  id: number;
  /** When it was earned, so one held while the keyboard is up can go stale. */
  at: number;
}

let current: Earned | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/**
 * Say the member earned `points`. A second earning while the first is still up
 * adds to it rather than replacing it, so two replies in a row read +10.
 */
export function earnedWheelies(points: number, why: string): void {
  if (points <= 0) return;
  const now = Date.now();
  current =
    current && now - current.at < WHEELIE_TOAST_MS
      ? {
          points: current.points + points,
          why: current.why === why ? why : 'for taking part',
          id: nextId++,
          at: now,
        }
      : { points, why, id: nextId++, at: now };
  emit();
}

/** Put away, when its time is up or it was tapped. */
export function dismissWheelies(id: number): void {
  if (current?.id !== id) return;
  current = null;
  emit();
}

/** How long it stays up: long enough to read and tap, as a snackbar's 4–10 seconds. */
export const WHEELIE_TOAST_MS = 5000;

export function useEarnedWheelies(): Earned | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => current,
    () => null,
  );
}

// ----------------------------------------------------------------- questions --

/**
 * A new topic, named (not anonymous, not as an organization): 10, and 50 more
 * when it is their first question (the ledger's first_questions: their
 * earliest topic asked as a question).
 */
export async function earnedForTopic(topicId: string, question: boolean): Promise<void> {
  if (!question) {
    earnedWheelies(WHEELIE_POINTS.post, 'for posting');
    return;
  }
  let first = false;
  try {
    const supabase = getSupabase();
    const { data: session } = await supabase.auth.getSession();
    const me = session.session?.user.id;
    if (me) {
      const { data } = await supabase
        .from('chat_topics')
        .select('id')
        .eq('author_id', me)
        .eq('is_question', true)
        .neq('id', topicId)
        .limit(1);
      first = Array.isArray(data) && data.length === 0;
    }
  } catch {
    // Unknown: the 10 alone, rather than promising 50 that may not come.
  }
  if (first) {
    earnedWheelies(
      WHEELIE_POINTS.question + WHEELIE_POINTS.firstQuestion,
      'for your first question',
    );
  } else earnedWheelies(WHEELIE_POINTS.question, 'for asking a question');
}

// ------------------------------------------------------------------- profile --

/** The columns private.wheelie_parts_filled counts as a question answered. */
const PROFILE_QUESTIONS = [
  'gender',
  'languages',
  'how_injured',
  'detail',
  'marital_status',
  'has_children',
  'children_when',
  'independence',
  'self_care',
  'employment',
  'field_of_work',
  'education',
  'education_when',
  'interests',
  'topics',
  'wants_to_mentor',
  'sports_equipment',
  'grants',
  'bio',
] as const;

function filledText(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * The parts of a profile that earn 10 each, as private.wheelie_parts_filled
 * counts them: the photo, injury, injury date, city and state, and each
 * question answered (any words, any list with something in it, yes or no).
 */
export function profileParts(row: Record<string, unknown>): Set<string> {
  const parts = new Set<string>();
  if (filledText(row.photo_path)) parts.add('photo');
  if (row.injury_type != null) parts.add('injury');
  if (row.injury_date != null) parts.add('injury_date');
  if (filledText(row.city)) parts.add('city');
  if (filledText(row.state)) parts.add('state');
  for (const key of PROFILE_QUESTIONS) {
    const value = row[key];
    if (
      filledText(value) ||
      (Array.isArray(value) && value.length > 0) ||
      typeof value === 'boolean'
    ) {
      parts.add(`q:${key}`);
    }
  }
  return parts;
}

let lastProfile: { id: string; parts: Set<string> } | null = null;

/**
 * Every read of the member's own row (lib/own-row.ts) passes by here: parts
 * filled since the last read earn 10 each. The first read after opening the
 * app only sets where they start, so nothing already earned is told again.
 */
export function ownRowRead(row: Record<string, unknown> | null): void {
  const id = typeof row?.id === 'string' ? row.id : null;
  if (!row || !id) {
    lastProfile = null;
    return;
  }
  const parts = profileParts(row);
  const before = lastProfile?.id === id ? lastProfile.parts : null;
  lastProfile = { id, parts };
  if (!before) return;
  let added = 0;
  for (const part of parts) if (!before.has(part)) added++;
  if (added > 0) {
    earnedWheelies(added * WHEELIE_POINTS.profilePart, 'for adding to your profile');
  }
}

/** For tests: forget the last profile and any toast. */
export function resetWheelieToast(): void {
  lastProfile = null;
  current = null;
  emit();
}
