/**
 * The rules of claim-number, with every outside thing passed in so the rules
 * can be tested.
 */

import { numberClaimedEmail } from './compose.ts';

export interface Deps {
  /** False past the limits (number_claim_may_send). */
  maySend(phone: string): Promise<boolean>;
  /** Twilio Verify texts a code: true once it went. */
  sendCode(phone: string): Promise<boolean>;
  /** Twilio Verify: true when the code is right and fresh. */
  checkCode(phone: string, code: string): Promise<boolean>;
  /** claim_number_for_sign_in: the account it now signs in to. */
  claim(phone: string): Promise<{ memberId: string; email: string } | null>;
  /** A one-time sign-in for that address, from Auth; sends nothing. */
  signInToken(email: string): Promise<string | null>;
  /**
   * Tells the database that token is this number's, so using it is not read as
   * the emailed link opened (20261225050000). False when the account was taken
   * back or another token replaced it meanwhile.
   */
  nameToken(phone: string, token: string): Promise<boolean>;
  sendEmail(to: string, email: { subject: string; text: string; html: string }): Promise<boolean>;
}

export interface Reply {
  status: number;
  body: Record<string, unknown>;
}

const PHONE = /^1\d{10}$/;
const CODE = /^\d{6}$/;

function digits(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/\D/g, '');
  return PHONE.test(clean) ? clean : null;
}

/**
 * `{ phone }` texts a code to any US number, member or not, within the limits:
 * `{ sent }`. Whether a member gave that number is said only to whoever then
 * types its code, so the page cannot be used to ask which numbers belong to
 * members.
 *
 * `{ phone, code }` answers `{ wrong: true }`, `{ claimed: false }` (no
 * account takes it), or `{ claimed: true, token }`: the token signs in, once,
 * to the account the number was just added to, whose address is told.
 */
export async function claimNumber(payload: unknown, deps: Deps): Promise<Reply> {
  const { phone: rawPhone, code: rawCode } = (payload ?? {}) as { phone?: unknown; code?: unknown };
  const phone = digits(rawPhone);
  if (!phone) return { status: 400, body: { error: 'A US mobile number.' } };

  if (rawCode === undefined) {
    if (!(await deps.maySend(phone))) return { status: 429, body: { sent: false } };
    return { status: 200, body: { sent: await deps.sendCode(phone) } };
  }

  const code = typeof rawCode === 'string' ? rawCode.trim() : '';
  if (!CODE.test(code) || !(await deps.checkCode(phone, code))) {
    return { status: 200, body: { wrong: true } };
  }
  const account = await deps.claim(phone);
  if (!account) return { status: 200, body: { claimed: false } };
  const made = await deps.signInToken(account.email);
  // Not named, not handed out.
  const token = made && (await deps.nameToken(phone, made).catch(() => false)) ? made : null;
  // The number is already on the account: if the one-time sign-in failed, a
  // second code signs in by it as for any member.
  await deps.sendEmail(account.email, numberClaimedEmail(phone));
  return { status: 200, body: token ? { claimed: true, token } : { claimed: true } };
}
