import { describeError, describeThrown } from '@/lib/describe-error';
import { formatPhoneInput, toE164 } from '@/lib/phone';
import { trackAction } from '@/lib/posthog';
import { hintSignIn } from '@/lib/sign-in-record';
import { siteOrigin } from '@/lib/site-origin';
import { getSupabase } from '@/lib/supabase';

/**
 * An invitation by text (the owner, 2026-12-06; 20261206120000).
 *
 * An administrator texts it from their own phone: the club texts nobody until
 * its texts are approved. Its link, `/join?text=<token>`, opens Join with the
 * number filled in, and "Join with this number" makes the account with no
 * code: the text went to that number, so the link stands for the code, as an
 * emailed invite's link stands for a confirmed address. invite-signup checks
 * the token is that number's. Once the number has an account the link does
 * nothing more.
 *
 * Like an emailed invite's token (invite-token.ts), the token is kept in
 * localStorage the moment /join loads, so it outlives the page.
 */

export const TEXT_INVITE_PARAM = 'text';
export const TEXT_INVITE_KEY = 'sciclub.textInvite';

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Keeps the token the address carries, if any. Returns the one now held. */
export function captureTextInvite(search: string): string | null {
  const token = new URLSearchParams(search).get(TEXT_INVITE_PARAM)?.trim();
  if (token) storage()?.setItem(TEXT_INVITE_KEY, token);
  return heldTextInvite();
}

export function heldTextInvite(): string | null {
  const held = storage()?.getItem(TEXT_INVITE_KEY);
  if (!held) return null;
  return held;
}

export function forgetTextInvite(): void {
  storage()?.removeItem(TEXT_INVITE_KEY);
}

export interface TextInvite {
  /** As Join's box shows it: (415) 555-0176. */
  phone: string;
  name: string | null;
  /** The organization's name, or the first name of whoever invited them. */
  from: string | null;
}

/** "14155550176" as the number box writes it. */
function boxNumber(digits: string): string {
  return formatPhoneInput(
    digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits,
  );
}

/**
 * What the held link says. Null for no token, one that is not live (used,
 * withdrawn, unknown), and on any failure: Join is then as it always was.
 */
export async function heldTextInviteDetails(): Promise<TextInvite | null> {
  const token = heldTextInvite();
  if (!token) return null;
  const result = await getSupabase().rpc('text_invite_for_token', { p_token: token });
  if (result.error) return null;
  const rows: unknown = result.data;
  const row = (Array.isArray(rows) ? rows[0] : rows) as Record<string, unknown> | undefined;
  if (!row || typeof row.phone !== 'string') {
    forgetTextInvite();
    return null;
  }
  const text = (value: unknown) =>
    typeof value === 'string' && value.trim() ? value.trim() : null;
  return { phone: boxNumber(row.phone), name: text(row.name), from: text(row.invited_by) };
}

/**
 * A password nobody sees, for the one sign-in right after an account is made
 * by a link (an invite's, a texted invitation's) or a code. After that the
 * account signs in by a code to its email or number (the owner, 2026-12-07:
 * "We should use codes for both e-mail and phone, so no need for passwords").
 */
export function randomPassword(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * "Join with this number": the account, made with the number confirmed, and
 * signed in. The password is random and never shown; it is only for this one
 * sign-in. `fallback` is any refusal (the number already has an account, the
 * link has gone): the page then texts a code, as for any number.
 */
export async function joinWithTextInvite(
  phone: string,
): Promise<{ ok: true } | { ok: false; fallback: true } | { ok: false; error: string }> {
  const token = heldTextInvite();
  const e164 = toE164(phone);
  if (!token || e164 === null) return { ok: false, fallback: true };
  const password = randomPassword();
  const made = await getSupabase().functions.invoke<{ created?: unknown }>('invite-signup', {
    body: { phone: e164, password, text_token: token },
  });
  if (made.error || made.data?.created !== true) return { ok: false, fallback: true };
  forgetTextInvite();
  hintSignIn({ provider: 'phone' });
  const { error } = await getSupabase().auth.signInWithPassword({ phone: `+${e164}`, password });
  return error
    ? { ok: false, error: describeError(error, 'You were not signed in. Try a text code instead.') }
    : { ok: true };
}

/** The address a texted invitation sends them to. */
export function textInviteUrl(token: string): string {
  return `${siteOrigin()}/join?${TEXT_INVITE_PARAM}=${encodeURIComponent(token)}`;
}

/** "?&body=" is the spelling iPhone and Android both read; the body is percent-encoded. */
export function textInviteLink(phone: string, body: string): string {
  const digits = phone.replace(/\D/g, '');
  const number = digits.length === 10 ? `1${digits}` : digits;
  return `sms:+${number}?&body=${encodeURIComponent(body)}`;
}

/** The token to text for a pending invite to a number, for whoever may text it. */
export async function textInviteToken(inviteId: string): Promise<Result<string>> {
  try {
    const result = await getSupabase().rpc('text_invite_link_token', { p_invite: inviteId });
    const { error } = result;
    const data: unknown = result.data;
    if (error) return { ok: false, error: describeError(error, 'The link could not be made.') };
    return typeof data === 'string'
      ? { ok: true, value: data }
      : { ok: false, error: 'The link could not be made.' };
  } catch (e) {
    return { ok: false, error: describeThrown(e, 'The link could not be made.') };
  }
}

/** Invites' "By text": the number on the list, and the token to text. */
export async function createTextInvite(input: {
  phone: string;
  name: string;
  note: string;
  organizationId: string | null;
}): Promise<Result<{ inviteId: string; token: string }> & { duplicate?: boolean }> {
  try {
    const result = await getSupabase().rpc('create_my_text_invite', {
      p_phone: input.phone,
      p_name: input.name.trim() || null,
      p_note: input.note.trim() || null,
      p_organization: input.organizationId,
    });
    const { error } = result;
    const data: unknown = result.data;
    if (error) {
      return {
        ok: false,
        error:
          error.code === '23505' || error.code === '22023'
            ? error.message.replace(/\.?$/, '.')
            : describeError(error, 'The invite was not added.'),
        ...(error.code === '23505' ? { duplicate: true } : {}),
      };
    }
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
    if (typeof row?.invite_id !== 'string' || typeof row.token !== 'string') {
      return { ok: false, error: 'The invite was not added.' };
    }
    trackAction('invite_created');
    return { ok: true, value: { inviteId: row.invite_id, token: row.token } };
  } catch (e) {
    return { ok: false, error: describeThrown(e, 'The invite was not added.') };
  }
}
