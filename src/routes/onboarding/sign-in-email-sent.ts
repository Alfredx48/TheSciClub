/**
 * The last sign-in email this tab asked for, so its code always has somewhere
 * to be typed (the owner, 2026-12-22: "You should not send multiple emails. It
 * should say email sent at time and let the user enter the code, instead of
 * throwing an error").
 *
 * A release reloads a page as it is left (src/lib/stay-current.ts), which is
 * just when somebody goes to their email. `open` brings Check your email back
 * after that. Asking again for the same address opens it too, with nothing
 * sent; its Resend is the one way to a second email.
 *
 * Kept for the tab, and until signed in. Never the code.
 */

const KEY = 'club:sign-in-email';
/** Inside the hour a code lasts (otp_expiry, supabase/config.toml), with time left to type it. */
const GOOD_FOR_MS = 45 * 60_000;
export const RESEND_WAIT = 60;

export interface SignInEmail {
  address: string;
  /** When it was sent, in milliseconds. */
  at: number;
  /** Check your email was showing, not Welcome back after Change email. */
  open: boolean;
}

export function keepSignInEmail(sent: SignInEmail): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(sent));
  } catch {
    // Storage blocked: a reload starts at Welcome back, as it used to.
  }
}

export function keptSignInEmail(): SignInEmail | null {
  try {
    const kept = JSON.parse(
      window.sessionStorage.getItem(KEY) ?? 'null',
    ) as Partial<SignInEmail> | null;
    if (typeof kept?.address !== 'string' || typeof kept.at !== 'number') return null;
    if (Date.now() - kept.at > GOOD_FOR_MS) return null;
    return { address: kept.address, at: kept.at, open: kept.open === true };
  } catch {
    return null;
  }
}

export function forgetSignInEmail(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}

/** Seconds until another may be asked for. */
export function resendWaitLeft(at: number): number {
  return Math.min(RESEND_WAIT, Math.max(0, Math.ceil(RESEND_WAIT - (Date.now() - at) / 1000)));
}
