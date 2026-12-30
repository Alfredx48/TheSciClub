import { describeError } from '@/lib/describe-error';
import { preparePhoto } from '@/lib/image';
import { columnsOf, readOwnRow } from '@/lib/own-row';
import { thumbPath, tinyPath, uploadPhoto } from '@/lib/photos';
import { trackAction } from '@/lib/posthog';
import { directoryChanged } from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';
import {
  type Completeness,
  type DatePrecision,
  type ExactLevel,
  hasNoInjury,
  INJURY_TYPES,
  type InjuryType,
  typeForLevel,
} from '@/types/domain';

/**
 * The answers onboarding collected, and the ability to correct them.
 *
 * These were asked once, quickly, often by somebody in a difficult moment. A
 * mistyped name or a level chosen in a hurry should not be permanent, and
 * without this the only way to fix one is to ask an administrator to delete the
 * account.
 *
 * The photo is handled here too rather than through the survey, because it
 * writes to storage as well as to the row.
 */

export interface MemberDetails {
  displayName: string;
  birthDate: string;
  exactLevel: ExactLevel | null;
  /** Para, quad, central cord or another condition (20261015000000). */
  injuryType: InjuryType | null;
  /** Only for a condition; typed, so '' while blank. */
  conditionName: string;
  completeness: Completeness;
  injuryDate: string | null;
  injuryDatePrecision: DatePrecision | null;
  /** Members see the date, not only how long ago (20261117030000). Off unless chosen. */
  showInjuryDate: boolean;
  /**
   * Members see the age worked out from the birthday (20261222190000). On
   * unless hidden. Absent where the database has no such column yet: nothing
   * is offered or written.
   */
  showAge?: boolean;
  city: string | null;
  state: string;
  /** Five digits or ''; kept so the map can count them at its middle (20261029040000). */
  zip: string;
  photoPath: string | null;
  /**
   * What is in the photograph, in the member's words, for whoever hears it
   * rather than sees it. Every avatar reads it as `alt`; null is `alt=""`,
   * decorative, with the name beside it. Belongs to one picture: a new photo
   * or none clears it.
   */
  photoAlt: string | null;
  showInBrowse: boolean;
  /** Counted on the map at their zip's middle, or their city's (20261029040000). */
  showOnMap: boolean;
  /**
   * Things this member has said they would rather not give — see
   * 20260917030000. Shared with the survey, which writes the same column, so
   * this is the whole set and not only the five below.
   */
  declined: string[];
}

/**
 * The five details the ring counts, and the key each is declined under.
 *
 * A list rather than five `if`s so the labels the screen shows, the keys the
 * database stores and the things `missingDetails` counts are one thing. They
 * disagreed once already — `state` became nullable for onboarding and nothing
 * told Me about it.
 *
 * The name and the birthday are deliberately absent. They are not counted as
 * missing (a row cannot exist without them) and they cannot be declined, so
 * there is nothing for them to be doing in this list.
 */
export const DECLINABLE_DETAILS = [
  { key: 'photo', label: 'a photo' },
  { key: 'exactLevel', label: 'your injury or condition' },
  { key: 'injuryDate', label: 'when you were injured' },
  { key: 'city', label: 'your city' },
  { key: 'state', label: 'your state' },
] as const;

export type DetailKey = (typeof DECLINABLE_DETAILS)[number]['key'];

/** Whether the details form has an answer for one of the five. */
export function detailIsFilled(details: MemberDetails, key: DetailKey): boolean {
  if (key === 'photo') return Boolean(details.photoPath);
  // Family or a professional answers both (the owner, 2026-11-04; 20261104150000).
  if ((key === 'exactLevel' || key === 'injuryDate') && hasNoInjury(details.injuryType)) {
    return true;
  }
  if (key === 'exactLevel') {
    return Boolean(details.exactLevel) || details.conditionName.trim() !== '';
  }
  if (key === 'injuryDate') return Boolean(details.injuryDate);
  if (key === 'city') return Boolean(details.city);
  return Boolean(details.state);
}

const COLUMNS =
  'display_name, birth_date, exact_level, injury_type, condition_name, completeness, injury_date, injury_date_precision, show_injury_date, show_age, city, state, zip, photo_path, photo_alt, show_in_browse, show_on_map, declined';

/* The client types individually selected columns as `any`, so each one is
 * narrowed on the way out rather than cast wholesale. A column that comes back
 * in an unexpected shape reads as empty instead of putting "[object Object]"
 * into somebody's name field. */
const asText = (v: unknown): string => (typeof v === 'string' ? v : '');
const asNullableText = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/**
 * What is still blank on somebody's details, in the words the screen uses.
 *
 * Onboarding can be finished early — name and birthday, then the door — so
 * these fields are routinely empty for a while rather than exceptional, and
 * Me needs to say how many are left without the person having to open the
 * editor to find out.
 *
 * Only genuine blanks. `completeness` is not counted: 'Do not know' is a real
 * answer a lot of people will give honestly, and nagging them to replace it
 * would be counting a fact as a gap. Name and birthday are not counted
 * either — a row cannot exist without them.
 *
 * A declined detail is not counted for the same reason 'Do not know' is not.
 * "I would rather not say where I live" is a decision, and a screen that keeps
 * listing it as missing is arguing with somebody who has already answered.
 *
 * Returns the labels rather than a number so that the count and the sentence
 * naming what is missing can never disagree.
 */
export function missingDetails(details: MemberDetails): string[] {
  const declined = new Set(details.declined);
  return DECLINABLE_DETAILS.filter(
    ({ key }) => !declined.has(key) && !detailIsFilled(details, key),
  ).map(({ label }) => label);
}

/**
 * How much of the details form is dealt with, as a percentage.
 *
 * The same arithmetic progressOf() does over the survey, over the five above:
 * filled or declined counts, blank does not. Me showed a count of what was
 * left, which answers "how much is missing" and not "how far along am I" — and
 * a count cannot say "finished" without also saying zero, which reads like a
 * broken badge rather than a finished profile.
 */
export function detailsPercent(details: MemberDetails): number {
  const declined = new Set(details.declined);
  const done = DECLINABLE_DETAILS.filter(
    ({ key }) => declined.has(key) || detailIsFilled(details, key),
  ).length;
  return Math.round((done / DECLINABLE_DETAILS.length) * 100);
}

/** "a photo, your city and your state" — an English list, not a comma dump. */
export function listInWords(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** `fresh`: a form about to be saved over reads the row now, not the shared copy. */
export async function loadDetails({
  fresh = false,
}: {
  fresh?: boolean;
} = {}): Promise<{ ok: true; details: MemberDetails } | { ok: false; error: string }> {
  const shared = await readOwnRow(columnsOf(COLUMNS), fresh ? { since: Date.now() } : {});
  if (shared?.error) {
    return {
      ok: false,
      error: describeError(shared.error, 'Could not load your details.'),
    };
  }
  let row = shared?.row;
  if (!shared) {
    const result = await getSupabase().from('members').select(COLUMNS).maybeSingle();
    if (result.error)
      return { ok: false, error: describeError(result.error, 'Could not load your details.') };
    row = result.data;
  }
  if (!row) return { ok: false, error: 'Your profile could not be found.' };
  return { ok: true, details: detailsFrom(row) };
}

/** A members row, or the part of one admin_member_profiles sends, as details. */
export function detailsFrom(row: Record<string, unknown>): MemberDetails {
  return {
    displayName: asText(row.display_name),
    birthDate: asText(row.birth_date),
    exactLevel: asNullableText(row.exact_level) as ExactLevel | null,
    // Somebody who joined before the kind was asked starts from their level.
    injuryType:
      injuryTypeOf(row.injury_type) ??
      typeForLevel(asNullableText(row.exact_level) as ExactLevel | null),
    conditionName: asNullableText(row.condition_name) ?? '',
    completeness: (asNullableText(row.completeness) ?? 'Do not know') as Completeness,
    injuryDate: asNullableText(row.injury_date),
    injuryDatePrecision: asNullableText(row.injury_date_precision) as DatePrecision | null,
    showInjuryDate: row.show_injury_date === true,
    ...(typeof row.show_age === 'boolean' ? { showAge: row.show_age } : {}),
    city: asNullableText(row.city),
    state: asText(row.state),
    zip: asNullableText(row.zip) ?? '',
    photoPath: asNullableText(row.photo_path),
    photoAlt: asNullableText(row.photo_alt),
    showInBrowse: row.show_in_browse !== false,
    showOnMap: row.show_on_map !== false,
    declined: Array.isArray(row.declined)
      ? row.declined.filter((v): v is string => typeof v === 'string')
      : [],
  };
}

function injuryTypeOf(value: unknown): InjuryType | null {
  return INJURY_TYPES.find((type) => type === value) ?? null;
}

function trimmedOrNull(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/**
 * What the row can refuse, in the form's words. The form offers only values
 * from these lists, so a constraint here means an older build; the trigger's
 * own sentence about being 18 passes through as it is.
 */
const DETAILS_REFUSAL = {
  attempt: 'Your details were not saved.',
  refused: 'Only an active member can change their details.',
  constraints: {
    members_display_name_check: 'A name cannot be blank.',
    members_injury_date_precision_paired: 'An injury date needs to say how exact it is.',
  },
};

const PHOTO_REFUSAL = {
  attempt: 'The photograph was not saved.',
  refused: 'You cannot change this photograph.',
};

export async function saveDetails(
  userId: string,
  details: MemberDetails,
  levelRange: string,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await getSupabase()
    .from('members')
    .update({
      display_name: details.displayName.trim(),
      birth_date: details.birthDate,
      exact_level: details.exactLevel === 'Do not know' ? null : details.exactLevel,
      // Derived from the exact level rather than edited separately, exactly as
      // onboarding does it, so the two cannot come apart.
      level_range: levelRange,
      injury_type: details.injuryType,
      // Only a condition has a name: the row refuses one anywhere else.
      condition_name:
        details.injuryType === 'condition' ? trimmedOrNull(details.conditionName) : null,
      completeness: details.completeness,
      injury_date: details.injuryDate,
      injury_date_precision: details.injuryDatePrecision,
      show_injury_date: details.showInjuryDate,
      ...(details.showAge === undefined ? {} : { show_age: details.showAge }),
      // An emptied city becomes null, not an empty string: "somewhere else" is
      // a real answer and should look the same in the database as never having
      // said. Spelled out rather than leaning on `||`, which reads as a typo.
      city: trimmedOrNull(details.city),
      state: details.state,
      // Five digits or nothing: the row refuses anything else.
      zip: /^[0-9]{5}$/.test(details.zip) ? details.zip : null,
      // Only with a photograph to describe; blank is none, as the city.
      photo_alt: details.photoPath ? trimmedOrNull(details.photoAlt) : null,
      // `show_in_browse` is deliberately not written here. It is set from Me,
      // on the tap, by `setShowInBrowse` — so a details form opened before
      // somebody hid themselves cannot put them back in the deck when they
      // press Save on a page that no longer shows the switch. It stays on
      // `MemberDetails` because Me reads it through `loadDetails`.
    })
    .eq('id', userId);
  trackAction(error ? 'profile_save_failed' : 'profile_saved');
  if (!error) directoryChanged();
  return error ? { ok: false, error: describeError(error, DETAILS_REFUSAL) } : { ok: true };
}

/**
 * Turn appearing in the deck on or off, and nothing else.
 *
 * Its own writer rather than a call to `saveDetails`, because the two are
 * different kinds of thing. Your details is a form: you edit several fields and
 * press Save, and until you do nothing has happened. Being findable is a
 * switch, and a switch that needed a separate Save somewhere else would leave a
 * member unsure whether they were hidden — which is the one question this
 * control exists to answer.
 *
 * Writing only this column also means a member can hide from Me without the
 * half-finished details form they may have open elsewhere being written over
 * the top of their row.
 */
export async function setShowInBrowse(
  userId: string,
  showInBrowse: boolean,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await getSupabase()
    .from('members')
    .update({ show_in_browse: showInBrowse })
    .eq('id', userId);
  if (!error) directoryChanged();
  return error ? { ok: false, error: describeError(error, 'That was not changed.') } : { ok: true };
}

/** "Show me on the map" in Me: writes only this column, as `setShowInBrowse`. */
export async function setShowOnMap(
  userId: string,
  showOnMap: boolean,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await getSupabase()
    .from('members')
    .update({ show_on_map: showOnMap })
    .eq('id', userId);
  if (!error) directoryChanged();
  return error ? { ok: false, error: describeError(error, 'That was not changed.') } : { ok: true };
}

/**
 * Replaces the profile photo. The file lands under the member's own id, which
 * is the only folder storage policy lets them write to.
 */
export async function savePhoto(
  userId: string,
  file: File,
): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  const supabase = getSupabase();
  // Fitted and re-encoded before it goes anywhere — see src/lib/image.ts. What
  // came off the phone was being served to every member: 7 megapixels and 2.6MB
  // to fill, in one place, a 34 pixel square.
  const { blob, ext } = await preparePhoto(file);
  // A fresh name each time: a reported photograph cannot be overwritten, and
  // the member must not meet a refusal for it (20261022130000).
  const path = `${userId}/profile-${crypto.randomUUID().slice(0, 8)}.${ext}`;

  const upload = await uploadPhoto(path, blob);
  if (upload.error) return { ok: false, error: describeError(upload.error, PHOTO_REFUSAL) };

  // The description was of the picture this one replaces.
  const { error } = await supabase
    .from('members')
    .update({ photo_path: path, photo_alt: null })
    .eq('id', userId);
  if (error) return { ok: false, error: describeError(error, PHOTO_REFUSAL) };
  // Only once the row names the new file: before, a refused update left it
  // naming a deleted one.
  await removeOtherPhotos(userId, path);
  directoryChanged();
  return { ok: true, path };
}

/**
 * Delete every other object in this member's photo folder (the new one's small
 * and tiny copies stay too).
 *
 * Each upload is a new object, so the old ones are left behind: the row moves,
 * the file does not. Found on the live bucket, a member with both
 * `profile.jpg` and `profile.jpeg`. A photograph named on a report stays:
 * storage skips what its policy refuses, and says nothing.
 *
 * Runs after the row moves, never before, and its failure is not the caller's: a
 * failure here costs some bytes, the other way round costs the photograph.
 */
async function removeOtherPhotos(userId: string, keep: string): Promise<void> {
  const supabase = getSupabase();
  const listed = await supabase.storage.from('photos').list(userId);
  if (listed.error) return;
  const kept = new Set([keep, thumbPath(keep), tinyPath(keep)]);
  const stale = listed.data.map((o) => `${userId}/${o.name}`).filter((full) => !kept.has(full));
  if (stale.length > 0) await supabase.storage.from('photos').remove(stale);
}

export async function removePhoto(userId: string): Promise<{ ok: boolean; error?: string }> {
  const { error } = await getSupabase()
    .from('members')
    .update({ photo_path: null, photo_alt: null })
    .eq('id', userId);
  if (!error) directoryChanged();
  return error
    ? { ok: false, error: describeError(error, 'The photograph was not removed.') }
    : { ok: true };
}
