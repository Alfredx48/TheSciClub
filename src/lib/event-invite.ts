import { describeError } from '@/lib/describe-error';
import { type PublicEvent, type PublicEventRow, publicEventFrom } from '@/lib/event-audience';
import { siteOrigin } from '@/lib/site-origin';
import { getSupabase } from '@/lib/supabase';

/**
 * Inviting people who are not in the club to an event, and their side of it
 * (20261114020000; the owner, 2026-11-14). The organizer sends a list; each
 * person's email opens the event's page with ?invite=<token>, which shows
 * them the event even when it is private, with their name and address filled
 * in, and "Accept invite and join the club".
 */

export type EventListOutcome =
  | 'added'
  | 'member_invited'
  | 'member'
  | 'repeat'
  | 'not_an_email'
  | 'blocked'
  | 'on_list'
  | 'limit';

export interface EventListEntry {
  email: string;
  name: string | null;
  outcome: EventListOutcome;
  inviteId: string | null;
}

export async function inviteListToEvent(input: {
  eventId: string;
  people: { email: string; name: string | null }[];
  message: string | null;
}): Promise<{ ok: true; entries: EventListEntry[] } | { ok: false; error: string }> {
  const result = await getSupabase().rpc('event_invite_list', {
    p_event: input.eventId,
    p_people: input.people,
    p_message: input.message,
  });
  if (result.error) {
    return { ok: false, error: describeError(result.error, 'Nobody was invited.') };
  }
  const rows: unknown = result.data;
  if (!Array.isArray(rows)) return { ok: false, error: 'Nobody was invited.' };
  return {
    ok: true,
    entries: (rows as Record<string, unknown>[]).map((r) => ({
      email: typeof r.email === 'string' ? r.email : '',
      name: typeof r.name === 'string' ? r.name : null,
      outcome: (typeof r.outcome === 'string' ? r.outcome : 'not_an_email') as EventListOutcome,
      inviteId: typeof r.invite_id === 'string' ? r.invite_id : null,
    })),
  };
}

export interface EventInvite {
  event: PublicEvent;
  guest: { email: string; name: string; phone: string };
  inviterName: string | null;
  /** They have pressed Accept before; the button still works. */
  accepted: boolean;
}

interface EventInviteRow extends PublicEventRow {
  guest_email: string;
  guest_name: string | null;
  guest_phone: string | null;
  inviter_name: string | null;
  accepted: boolean | null;
}

/** The invite a link holds; null when it is used, withdrawn or not an event's. */
export async function fetchEventInvite(
  token: string,
): Promise<{ ok: true; value: EventInvite | null } | { ok: false; error: string }> {
  try {
    const { data, error } = (await getSupabase().rpc('event_invite_page', {
      p_token: token,
    })) as { data: unknown; error: { message: string } | null };
    if (error) return { ok: false, error: describeError(error, 'Could not open this invite.') };
    const row = (data as EventInviteRow[] | null)?.[0];
    if (!row) return { ok: true, value: null };
    return {
      ok: true,
      value: {
        event: publicEventFrom(row),
        guest: { email: row.guest_email, name: row.guest_name ?? '', phone: row.guest_phone ?? '' },
        inviterName: row.inviter_name,
        accepted: Boolean(row.accepted),
      },
    };
  } catch {
    return { ok: false, error: 'Could not open this invite. Check your connection.' };
  }
}

/**
 * An answer to an event invite (20261114070000): from the email's Going,
 * Maybe or Can't go, or the same buttons on the page.
 */
export type InviteAnswer = 'going' | 'interested' | 'no';

export function inviteAnswerFrom(value: string | null | undefined): InviteAnswer | null {
  return value === 'going' || value === 'interested' || value === 'no' ? value : null;
}

/** Saves their answer; a name only when they typed one. */
export async function answerEventInvite(
  token: string,
  answer: InviteAnswer,
  name?: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { error } = await getSupabase().rpc('rsvp_event_invite', {
      p_token: token,
      p_status: answer,
      p_name: name?.trim() ? name.trim() : null,
    });
    return error
      ? { ok: false, error: describeError(error, 'Your answer was not saved.') }
      : { ok: true };
  } catch {
    return { ok: false, error: 'Your answer was not saved. Check your connection.' };
  }
}

/** Their answer so far; null when none, or when it cannot be read. */
export async function fetchInviteAnswer(token: string): Promise<InviteAnswer | null> {
  try {
    const { data, error } = (await getSupabase().rpc('event_invite_answer', {
      p_token: token,
    })) as { data: unknown; error: unknown };
    return error ? null : inviteAnswerFrom(typeof data === 'string' ? data : null);
  } catch {
    return null;
  }
}

/**
 * An event's Invite by text (the owner, 2026-12-07; 20261207150000). The
 * organizer texts it from their own phone, as Invites' By text: the club texts
 * nobody itself.
 *
 * - `added`: not in the club; the number is on the club's invite list, naming
 *   the event, and `token` is for the text's link, /e/<event>?text=<token>.
 * - `member_invited`: a member, now on an invite-only event's list and told.
 * - `member`: a member who can see it already.
 */
export type EventTextOutcome = 'added' | 'member_invited' | 'member';

export async function textEventInvite(input: {
  eventId: string;
  phone: string;
  name: string | null;
}): Promise<
  { ok: true; outcome: EventTextOutcome; token: string | null } | { ok: false; error: string }
> {
  try {
    const result = await getSupabase().rpc('event_text_invite', {
      p_event: input.eventId,
      p_phone: input.phone,
      p_name: input.name?.trim() ? input.name.trim() : null,
    });
    if (result.error) {
      return { ok: false, error: describeError(result.error, 'Nobody was invited.') };
    }
    const rows: unknown = result.data;
    const row = (Array.isArray(rows) ? rows[0] : rows) as Record<string, unknown> | undefined;
    const outcome = row?.outcome;
    if (outcome !== 'added' && outcome !== 'member_invited' && outcome !== 'member') {
      return { ok: false, error: 'Nobody was invited.' };
    }
    return { ok: true, outcome, token: typeof row?.token === 'string' ? row.token : null };
  } catch {
    return { ok: false, error: 'Nobody was invited. Check your connection.' };
  }
}

/** The texted invite's link, to the event's own page. */
export function eventTextInviteUrl(eventId: string, token: string): string {
  return `${siteOrigin()}/e/${eventId}?${EVENT_TEXT_PARAM}=${encodeURIComponent(token)}`;
}

/** The address's name for a texted invite's token on an event's page. */
export const EVENT_TEXT_PARAM = 'text';

/**
 * The words the organizer texts: who, what and when, and the link. Plain
 * quotes and dashes, so it stays one text part as SMS.
 */
export function eventTextBody(input: {
  name: string | null;
  from: string | null;
  title: string;
  when: string | null;
  url: string;
  member: boolean;
}): string {
  const first = input.name?.trim().split(/\s+/)[0] ?? '';
  const me = input.from?.trim().split(/\s+/)[0] ?? '';
  const hi = `Hi${first ? ` ${first}` : ''}`;
  // Plain quotes, dashes and spaces: Intl puts a narrow no-break space before
  // PM, and one such character makes a text cost two or three parts.
  const plain = (s: string) =>
    s
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/[\u00A0\u202F]/g, ' ');
  const opening = me ? `${hi}, it's ${me}. I've invited you to` : `${hi}, you're invited to`;
  const tail = input.member
    ? 'Open it in The SCI Club'
    : 'See it and join The SCI Club to say if you can come';
  const when = input.when ? ` on ${input.when}` : '';
  return plain(`${opening} ${input.title}${when}. ${tail}: ${input.url}`);
}

export interface EventTextInvite {
  event: PublicEvent;
  guestName: string | null;
  inviterName: string | null;
}

/** The event a texted link opens; null when the link is used, withdrawn or unknown. */
export async function fetchEventTextInvite(
  token: string,
): Promise<{ ok: true; value: EventTextInvite | null } | { ok: false; error: string }> {
  try {
    const { data, error } = (await getSupabase().rpc('event_text_invite_page', {
      p_token: token,
    })) as { data: unknown; error: { message: string } | null };
    if (error) return { ok: false, error: describeError(error, 'Could not open this invite.') };
    const row = (
      data as (PublicEventRow & { guest_name: string | null; inviter_name: string | null })[] | null
    )?.[0];
    if (!row) return { ok: true, value: null };
    return {
      ok: true,
      value: {
        event: publicEventFrom(row),
        guestName: row.guest_name,
        inviterName: row.inviter_name,
      },
    };
  } catch {
    return { ok: false, error: 'Could not open this invite. Check your connection.' };
  }
}
