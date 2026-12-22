/**
 * The last sign-in code this tab asked for, by email and by text, so it always
 * has somewhere to be typed (the owner, 2026-12-22: "You should not send
 * multiple emails. It should say email sent at time and let the user enter the
 * code, instead of throwing an error"; texted codes the same day).
 *
 * A release reloads a page as it is left (src/lib/stay-current.ts), which is
 * just when somebody goes to their email or their texts. `open` brings the
 * code's screen back after that. Asking again for the same address or number
 * opens it too, with nothing sent; the resend there is the one way to another.
 *
 * Kept for the tab, and until signed in. Never the code.
 */

export type CodeWay = 'email' | 'phone';

const KEYS: Record<CodeWay, string> = {
  email: 'club:sign-in-email',
  phone: 'club:sign-in-text',
};
/**
 * Inside how long a code lasts, with time left to type it: an hour by email
 * (otp_expiry, supabase/config.toml), ten minutes by text (Twilio Verify).
 */
const GOOD_FOR_MS: Record<CodeWay, number> = { email: 45 * 60_000, phone: 9 * 60_000 };
export const RESEND_WAIT = 60;

export interface CodeSent {
  /** The address, or the number as it was typed. */
  to: string;
  /** When it was sent, in milliseconds. */
  at: number;
  /** The code's screen was showing, not the box it was asked for from. */
  open: boolean;
  /** Where it was asked for. An email from Join is confirm-elsewhere.ts's. */
  door: 'signin' | 'join';
}

export function keepCodeSent(way: CodeWay, sent: CodeSent): void {
  try {
    window.sessionStorage.setItem(KEYS[way], JSON.stringify(sent));
  } catch {
    // Storage blocked: a reload starts at the door, as it used to.
  }
}

export function keptCodeSent(way: CodeWay): CodeSent | null {
  try {
    const kept = JSON.parse(
      window.sessionStorage.getItem(KEYS[way]) ?? 'null',
    ) as Partial<CodeSent> | null;
    if (typeof kept?.to !== 'string' || typeof kept.at !== 'number') return null;
    if (Date.now() - kept.at > GOOD_FOR_MS[way]) return null;
    return {
      to: kept.to,
      at: kept.at,
      open: kept.open === true,
      door: kept.door === 'join' ? 'join' : 'signin',
    };
  } catch {
    return null;
  }
}

export function forgetCodeSent(way: CodeWay): void {
  try {
    window.sessionStorage.removeItem(KEYS[way]);
  } catch {
    // Nothing was kept.
  }
}

/** Seconds until another may be asked for. */
export function resendWaitLeft(at: number): number {
  return Math.min(RESEND_WAIT, Math.max(0, Math.ceil(RESEND_WAIT - (Date.now() - at) / 1000)));
}
