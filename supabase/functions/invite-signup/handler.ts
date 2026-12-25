/**
 * The rules of invite-signup (the owner, 2026-11-01): a sign-up with nothing to
 * wait for.
 *
 *   - An invite link: it was emailed to them, so they are trusted, with whatever
 *     address they join with.
 *   - A live organization's or partner's code: these are people at an event, who
 *     have no time to go to their email and back. Nothing proves the address
 *     here, a choice made for that reason.
 *
 * Neither is used for an address with a pending invite of its own, or somebody
 * could take that person's place.
 *
 * Only a link used at the address it went to proves the address. Any other
 * account is noted as unproven, to be confirmed from Me (20261104110000); if
 * that cannot be noted, the account is taken away again.
 *
 * Otherwise, an address that may join now (invited, or joining is open: the
 * sign-up hook's rule) is let in too, to confirm later (the owner, 2026-11-10).
 *
 * Anything else answers `created: false`, with no reason given, and the page
 * goes on to the ordinary sign-up. That sign-up says what needs saying, and
 * this says nothing about whether an address has an account.
 *
 * A texted invitation's link (the owner, 2026-12-06; 20261206120000), as
 * `{ phone, password, text_token }`: it was texted to that number, so it
 * stands for the code Auth would text, and the account is made with the
 * number confirmed. Only for the number it went to. The password is the
 * page's own, random and never shown, to sign in with this once; after, the
 * number signs in by a texted code as any other. A number that already has
 * an account is refused by Auth, so the link works once. The account is noted
 * as joined by the link, so the number's first texted code ends the sign-ins
 * from before it (20261222110000).
 */

export const MIN_PASSWORD = 8;

/** Eleven digits, a US number with its 1, or null. As Auth and invites keep it. */
export function usNumber(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  const number = digits.length === 10 ? `1${digits}` : digits;
  return /^1[0-9]{10}$/.test(number) ? number : null;
}

export interface Deps {
  /** The address the token's invite was sent to; null for any token not usable. */
  inviteAddress(token: string): Promise<string | null>;
  /** Whether a code is live and lets people in, not only gives credit. */
  codeAdmits(code: string): Promise<boolean>;
  /** Whether a pending invite is waiting for this address. */
  invited(address: string): Promise<boolean>;
  /** Not blocked, and invited or joining is open (email_may_join_now). */
  mayJoin(address: string): Promise<boolean>;
  /** Makes the account, confirmed: its id, or null if it was refused for any reason. */
  createConfirmedUser(
    email: string,
    password: string,
    metadata: Record<string, string>,
  ): Promise<string | null>;
  /** Notes the account's address as unproven (note_unproven_email). */
  noteUnproven(account: string): Promise<boolean>;
  /** Deletes an account just made: true once it is gone. */
  removeUser(account: string): Promise<boolean>;
  /** The number a texted invitation's token went to (eleven digits); null for any token not usable. */
  textInviteNumber(token: string): Promise<string | null>;
  /** Makes the account with the number confirmed: its id, or null if refused for any reason. */
  createConfirmedPhoneUser(number: string, password: string): Promise<string | null>;
  /** Notes the account as joined by a texted link (note_texted_join). */
  noteTextedJoin(account: string): Promise<boolean>;
}

/**
 * True once the account just made is noted. Otherwise, refused, failed or not
 * answered, the account is taken away again, tried twice: without its note it
 * would read as proven.
 */
async function notedOrRemoved(
  deps: Deps,
  account: string,
  note: (account: string) => Promise<boolean>,
): Promise<boolean> {
  if (await note(account).catch(() => false)) return true;
  for (let tries = 0; tries < 2; tries += 1) {
    if (await deps.removeUser(account).catch(() => false)) return false;
  }
  console.error('invite-signup: an account was left without its note');
  return false;
}

async function byText(body: Record<string, unknown>, deps: Deps): Promise<{ created: boolean }> {
  const { phone, password, text_token: token } = body;
  if (typeof phone !== 'string' || typeof password !== 'string' || typeof token !== 'string') {
    return { created: false };
  }
  const number = usNumber(phone);
  if (!number || password.length < MIN_PASSWORD || !token.trim()) return { created: false };
  if ((await deps.textInviteNumber(token.trim())) !== number) return { created: false };
  const account = await deps.createConfirmedPhoneUser(number, password);
  if (!account) return { created: false };
  return { created: await notedOrRemoved(deps, account, (id) => deps.noteTextedJoin(id)) };
}

async function make(
  deps: Deps,
  address: string,
  password: string,
  metadata: Record<string, string>,
  proven: boolean,
): Promise<{ created: boolean }> {
  const account = await deps.createConfirmedUser(address, password, metadata);
  if (!account) return { created: false };
  return {
    created: proven || (await notedOrRemoved(deps, account, (id) => deps.noteUnproven(id))),
  };
}

export async function inviteSignup(body: unknown, deps: Deps): Promise<{ created: boolean }> {
  const fields = (body ?? {}) as Record<string, unknown>;
  if ('text_token' in fields) return byText(fields, deps);
  const { email, password, token, code } = fields;
  if (typeof email !== 'string' || typeof password !== 'string') return { created: false };
  const address = email.trim().toLowerCase();
  if (!address || password.length < MIN_PASSWORD) return { created: false };

  if (typeof token === 'string' && token.trim()) {
    const sentTo = (await deps.inviteAddress(token))?.toLowerCase();
    if (sentTo && (sentTo === address || !(await deps.invited(address)))) {
      return make(deps, address, password, { invite_token: token }, sentTo === address);
    }
  }

  if (typeof code === 'string' && code.trim()) {
    if ((await deps.codeAdmits(code)) && !(await deps.invited(address))) {
      return make(deps, address, password, { qr_code: code }, false);
    }
  }

  if (await deps.mayJoin(address)) {
    const held: Record<string, string> = {};
    if (typeof token === 'string' && token.trim()) held.invite_token = token;
    if (typeof code === 'string' && code.trim()) held.qr_code = code;
    return make(deps, address, password, held, false);
  }
  return { created: false };
}
