/**
 * The rules of home-screen-handoff, with the two outside calls passed in so
 * they can be tested.
 */

export interface Deps {
  /**
   * Uses the code up and opens the hand-off's record; the account's confirmed
   * address, or null for any refusal.
   */
  redeem: (code: string) => Promise<string | null>;
  /**
   * The same, for a code with the secret the app kept (20261115110000): a code
   * /app-sign-in bound to that secret is answered only with it.
   */
  redeemWithSecret: (code: string, verifier: string) => Promise<string | null>;
  /**
   * Uses up the sign-in a browser left for this secret (20261015010000); the
   * address, or null for one not left yet, used or expired.
   */
  redeemPairing: (secret: string) => Promise<string | null>;
  /** A one-time sign-in for that address, as a token hash; nothing is emailed. */
  signInHash: (email: string) => Promise<string | null>;
  /**
   * Tells the database that hash is this code's or secret's, so using it is not
   * read as the emailed link opened (20261225050000). False when the account was
   * taken back or another token replaced it meanwhile.
   */
  nameToken: (handOff: string, tokenHash: string) => Promise<boolean>;
}

export interface Reply {
  status: number;
  body: Record<string, unknown>;
}

/**
 * What issue_home_screen_handoff makes, and the secret the app keeps for a
 * pairing (src/lib/google-in-browser.ts): 32 random bytes, base64url, no padding.
 */
const CODE = /^[A-Za-z0-9_-]{43}$/;

/**
 * `{ code }`: the cookie iOS copied in when the app was added.
 * `{ pairing }`: the app's secret, for the sign-in Chrome or Safari left it.
 * `{ code, verifier }`: a code the iPhone app was sent, with the secret it kept.
 */
export async function handOff(payload: unknown, deps: Deps): Promise<Reply> {
  // Malformed, unknown, used and expired all answer alike: nothing to learn.
  // A pairing not filled yet answers the same; the app asks again.
  const gone: Reply = { status: 404, body: { error: 'That sign-in has expired. Sign in here.' } };
  const given = payload as { code?: unknown; pairing?: unknown; verifier?: unknown } | null;
  const code = given?.code;
  const pairing = given?.pairing;
  const verifier = given?.verifier;
  let email: string | null;
  let started: string;
  if (typeof code === 'string' && CODE.test(code)) {
    started = code;
    email =
      typeof verifier === 'string' && CODE.test(verifier)
        ? await deps.redeemWithSecret(code, verifier)
        : await deps.redeem(code);
  } else if (typeof pairing === 'string' && CODE.test(pairing)) {
    started = pairing;
    email = await deps.redeemPairing(pairing);
  } else return gone;
  if (!email) return gone;

  const tokenHash = await deps.signInHash(email);
  // Not named, not handed out.
  if (!tokenHash || !(await deps.nameToken(started, tokenHash).catch(() => false))) {
    return { status: 502, body: { error: 'Could not sign you in. Sign in here.' } };
  }
  return { status: 200, body: { token_hash: tokenHash } };
}
