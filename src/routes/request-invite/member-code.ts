/**
 * The code Request an invite sent to a member's own email or number (the
 * owner, 2026-12-07: "Just let them log in with the code sent to them"), kept
 * for the tab as sign-in-code-sent.ts keeps Welcome back's (2026-12-22). A
 * release reloads a page as it is left (src/lib/stay-current.ts), which is
 * just when somebody goes to their email or texts for the code: the screen
 * comes back to type it, and asking again for the same address or number
 * opens it with nothing sent, even after going back to the form.
 *
 * Never the code. Gone once they are signed in, or when it would have
 * expired.
 */

const KEY = 'club:request-invite-code';
/** As sign-in-code-sent.ts: inside an hour by email, ten minutes by text. */
const GOOD_FOR_MS = { email: 45 * 60_000, phone: 9 * 60_000 } as const;

export interface MemberCode {
  by: 'email' | 'phone';
  /** The address, or the number as it was typed. */
  to: string;
  /** When it was sent, in milliseconds. */
  at: number;
  /** Its screen was showing, not the form: a reload opens it again. */
  open: boolean;
}

export function keepMemberCode(code: MemberCode): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(code));
  } catch {
    // Storage blocked: a reload starts at the form, as it used to.
  }
}

export function keptMemberCode(): MemberCode | null {
  try {
    const kept = JSON.parse(
      window.sessionStorage.getItem(KEY) ?? 'null',
    ) as Partial<MemberCode> | null;
    if (kept === null || (kept.by !== 'email' && kept.by !== 'phone')) return null;
    if (typeof kept.to !== 'string' || typeof kept.at !== 'number') return null;
    if (Date.now() - kept.at > GOOD_FOR_MS[kept.by]) return null;
    return { by: kept.by, to: kept.to, at: kept.at, open: kept.open === true };
  } catch {
    return null;
  }
}

export function forgetMemberCode(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}
