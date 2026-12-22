import type { UserIdentity } from '@supabase/supabase-js';
import { describeError, secondsUntilAnother } from '@/lib/describe-error';
import { heldInviteToken } from '@/lib/invite-token';
import { toE164 } from '@/lib/phone';
import { heldQrCode } from '@/lib/qr-codes';
import { signInAccountExists } from '@/lib/sign-in-account';
import { hintSignIn } from '@/lib/sign-in-record';
import { getSupabase } from '@/lib/supabase';

/**
 * "Text me a code": signing in and joining by a code texted to a US mobile
 * (the owner, 2026-11-30). Supabase Auth sends and checks the codes through
 * its Phone provider, set to Twilio Verify; the club's own texting campaign is
 * not involved.
 *
 * Behind VITE_PHONE_SIGN_IN until the owner has made the Verify service and
 * set the provider. Unset, nothing here is shown.
 *
 * A number used to sign in is never consent to the club's texts: nothing here
 * writes sms_consents, and the onboarding phone step's box stays unticked.
 * Joining refuses an uninvited number before any text goes out
 * (signup_needs_an_invite, 20261130100000); a held invite link's token and a
 * scanned code travel in the sign-up's data, as an email sign-up's do.
 */

export function phoneSignInEnabled(): boolean {
  return Boolean(import.meta.env.VITE_PHONE_SIGN_IN);
}

/** Verify's default length; the service must keep it at 6. */
export const PHONE_CODE_LENGTH = 6;

/** What signup_needs_an_invite answers for a phone sign-up, word for word. */
export const NOT_INVITED_NUMBER = 'This number is not on the invite list.';

export type Result =
  | { ok: true }
  /**
   * `sentAlready`: seconds until this number may be texted another; the last
   * one is good. `spent`: the code was right, and is used up without signing in.
   */
  | {
      ok: false;
      error: string;
      notInvited?: boolean;
      sentAlready?: number;
      spent?: boolean;
    };

interface AuthFailure {
  status?: number | undefined;
  code?: string | undefined;
  message: string;
}

function plus(e164: string): string {
  return `+${e164}`;
}

function sendFailure(error: AuthFailure, attempt: string): Result {
  if (error.status === 403 && error.message === NOT_INVITED_NUMBER) {
    return { ok: false, error: NOT_INVITED_NUMBER, notInvited: true };
  }
  if (error.status === 429 || error.code === 'over_sms_send_rate_limit') {
    const sentAlready = secondsUntilAnother(error.message);
    return {
      ok: false,
      error: 'Too many codes asked for. Wait a minute, then try again.',
      ...(sentAlready === undefined ? {} : { sentAlready }),
    };
  }
  if (error.code === 'sms_send_failed') {
    return { ok: false, error: 'We could not text that number. Check it, or use another way in.' };
  }
  if (error.code === 'phone_exists') {
    return { ok: false, error: 'That number already signs in to another account.' };
  }
  return { ok: false, error: describeError(error, attempt) };
}

function codeFailure(error: AuthFailure): Result {
  return {
    ok: false,
    error:
      error.code === 'otp_expired'
        ? 'That code has expired or is not right. Check it, or send a new one.'
        : describeError(error, 'That code did not work.'),
  };
}

function cleanCode(code: string): string | null {
  const token = code.replace(/\D/g, '');
  return token.length === PHONE_CODE_LENGTH ? token : null;
}

/** Welcome back, for a number no account signs in with. */
export const NO_ACCOUNT_FOR_NUMBER =
  'No account signs in with this number. Joined with email, Google or Apple? Sign in that way, then add your number on Me → Account.';

/**
 * Texts a code. From Join, a number with an account signs in, and a new one
 * becomes an account only if the hook lets it in; as with email, a refusal
 * says the number is not invited (the owner's choice, 20261012040000). From
 * Welcome back, a number makes no account: a member who has not linked theirs
 * on Me → Account would otherwise get a second, empty one (the owner,
 * 2026-11-30).
 */
export async function sendSignInCode(phone: string, door: 'signin' | 'join'): Promise<Result> {
  const e164 = toE164(phone);
  if (e164 === null) return { ok: false, error: 'Enter a 10-digit US mobile number.' };
  const joining = door === 'join';
  // Welcome back asks first, and texts nothing to a number no account has
  // (the owner, 2026-12-08; membership is not secret).
  if (!joining && (await signInAccountExists({ phone: e164 })) === false) {
    return { ok: false, error: NO_ACCOUNT_FOR_NUMBER };
  }
  const token = joining ? heldInviteToken() : null;
  const code = joining ? heldQrCode() : null;
  const { error } = await getSupabase().auth.signInWithOtp({
    phone: plus(e164),
    options: {
      channel: 'sms',
      shouldCreateUser: joining,
      ...(token || code
        ? {
            data: { ...(token ? { invite_token: token } : {}), ...(code ? { qr_code: code } : {}) },
          }
        : {}),
    },
  });
  if (
    error &&
    !joining &&
    (error.code === 'otp_disabled' || /signups not allowed/i.test(error.message))
  ) {
    return sendClaimCode(e164);
  }
  if (!error) setClaiming(null);
  return error ? sendFailure(error, 'The code was not sent. Try again in a minute.') : { ok: true };
}

/**
 * Request an invite, for a number that already signs in to an account (the
 * owner, 2026-12-07: "Just let them log in with the code sent to them"):
 * texts the code and answers `member: true`; `member: false` for a number no
 * account uses, and nothing is texted.
 */
export async function sendCodeIfMember(
  phone: string,
): Promise<{ ok: true; member: boolean } | { ok: false; error: string }> {
  const e164 = toE164(phone);
  if (e164 === null) return { ok: false, error: 'Enter a 10-digit US mobile number.' };
  const { error } = await getSupabase().auth.signInWithOtp({
    phone: plus(e164),
    options: { channel: 'sms', shouldCreateUser: false },
  });
  if (!error) {
    setClaiming(null);
    return { ok: true, member: true };
  }
  if (error.code === 'otp_disabled' || /signups not allowed/i.test(error.message)) {
    return { ok: true, member: false };
  }
  const failed = sendFailure(error, 'The code was not sent. Try again in a minute.');
  return { ok: false, error: failed.ok ? '' : failed.error };
}

/**
 * The number Welcome back texted through claim-number: no account signs in
 * with it yet, but a member may have given it on their profile before numbers
 * could sign in (20261204010000). Its code goes back there, not to Auth.
 * Kept for the tab too: a release can reload the page while they are at their
 * texts (src/lib/stay-current.ts), and the code would then go to the wrong one.
 */
const CLAIMING_KEY = 'club:claiming-number';

function claiming(): string | null {
  try {
    return window.sessionStorage.getItem(CLAIMING_KEY) ?? claimingHere;
  } catch {
    return claimingHere;
  }
}

/** For a browser that blocks storage: this page's own memory. */
let claimingHere: string | null = null;

function setClaiming(e164: string | null): void {
  claimingHere = e164;
  try {
    if (e164 === null) window.sessionStorage.removeItem(CLAIMING_KEY);
    else window.sessionStorage.setItem(CLAIMING_KEY, e164);
  } catch {
    // Storage blocked: claimingHere has it.
  }
}

/**
 * Any US number gets the code, member's or not: who gave it is said only to
 * whoever types the code, so Welcome back cannot be used to find out which
 * numbers are members' (the owner, 2026-12-03).
 */
async function sendClaimCode(e164: string): Promise<Result> {
  const answer = await getSupabase().functions.invoke<{ sent?: unknown }>('claim-number', {
    body: { phone: e164 },
  });
  if (answer.data?.sent === true) {
    setClaiming(e164);
    return { ok: true };
  }
  const status = (answer.error as { context?: { status?: number } } | null)?.context?.status;
  return {
    ok: false,
    error:
      status === 429
        ? 'Too many codes asked for. Wait an hour, or use another way in.'
        : 'The code was not sent. Try again in a minute.',
  };
}

async function claimWithCode(e164: string, token: string): Promise<Result> {
  const answer = await getSupabase().functions.invoke<{
    wrong?: unknown;
    claimed?: unknown;
    token?: unknown;
  }>('claim-number', { body: { phone: e164, code: token } });
  const data = answer.data;
  if (answer.error || !data) return { ok: false, error: 'That code did not work. Try again.' };
  if (data.wrong === true) {
    return {
      ok: false,
      error: 'That code has expired or is not right. Check it, or send a new one.',
    };
  }
  if (data.claimed !== true) {
    setClaiming(null);
    return { ok: false, error: NO_ACCOUNT_FOR_NUMBER, spent: true };
  }
  setClaiming(null);
  if (typeof data.token !== 'string') {
    // The number is on the account now; the usual code signs in by it.
    return {
      ok: false,
      error: 'Your number is added. Press Send a new code to sign in.',
      spent: true,
    };
  }
  const { error } = await getSupabase().auth.verifyOtp({ token_hash: data.token, type: 'email' });
  return error ? codeFailure(error) : { ok: true };
}

/** The texted code: a session follows, and onboarding's invite check takes over. */
export async function verifySignInCode(phone: string, code: string): Promise<Result> {
  const e164 = toE164(phone);
  const token = cleanCode(code);
  if (e164 === null) return { ok: false, error: 'Enter a 10-digit US mobile number.' };
  if (token === null) return { ok: false, error: `Enter the ${PHONE_CODE_LENGTH}-digit code.` };
  // A texted code begins a session as `otp`, as an emailed one does (20261202000000).
  hintSignIn({ provider: 'phone' });
  if (claiming() === e164) return claimWithCode(e164, token);
  const { error } = await getSupabase().auth.verifyOtp({
    phone: plus(e164),
    token,
    type: 'sms',
  });
  return error ? codeFailure(error) : { ok: true };
}

/**
 * Me → Account: a member adds a number to sign in with, or changes it. Auth
 * texts the new number a code and keeps the old one until it is typed.
 */
export async function addSignInPhone(phone: string): Promise<Result> {
  const e164 = toE164(phone);
  if (e164 === null) return { ok: false, error: 'Enter a 10-digit US mobile number.' };
  const { error } = await getSupabase().auth.updateUser({ phone: plus(e164) });
  return error ? sendFailure(error, 'The code was not sent. Try again in a minute.') : { ok: true };
}

export async function confirmSignInPhone(phone: string, code: string): Promise<Result> {
  const e164 = toE164(phone);
  const token = cleanCode(code);
  if (e164 === null) return { ok: false, error: 'Enter a 10-digit US mobile number.' };
  if (token === null) return { ok: false, error: `Enter the ${PHONE_CODE_LENGTH}-digit code.` };
  const { error } = await getSupabase().auth.verifyOtp({
    phone: plus(e164),
    token,
    type: 'phone_change',
  });
  return error ? codeFailure(error) : { ok: true };
}

/** Takes the number off as a way in; Me offers it only while another way in remains. */
export async function removeSignInPhone(identity: UserIdentity): Promise<Result> {
  const { error } = await getSupabase().auth.unlinkIdentity(identity);
  return error
    ? { ok: false, error: describeError(error, 'The number was not taken off. Try again.') }
    : { ok: true };
}
