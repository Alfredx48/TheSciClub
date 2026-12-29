/**
 * The rules of prove-email, with every outside thing passed in so the rules
 * can be tested.
 */

import { confirmEmail, confirmLinkEmail, proveLinks } from './compose.ts';

export interface Deps {
  /** The signed-in caller's id for this bearer token, or null. */
  callerId(jwt: string): Promise<string | null>;
  /**
   * The address to email the code or link to, or null to send none
   * (start_email_proof). A link lasts an hour, a code 10 minutes.
   */
  start(
    account: string,
    codeHash: string,
    link: boolean,
    shortHash?: string,
  ): Promise<string | null>;
  /** change_unproven_email: 'changed', or why not. */
  change(account: string, address: string): Promise<string>;
  /** True when the code was right (finish_email_proof). */
  finish(account: string, codeHash: string): Promise<boolean>;
  sendEmail(to: string, email: { subject: string; text: string; html: string }): Promise<boolean>;
  /** Six random digits. */
  newCode(): string;
  /** 64 random hex digits, for a link. */
  newToken(): string;
  /** The site the link opens, with no trailing slash. */
  siteUrl: string;
}

export interface Reply {
  status: number;
  body: Record<string, unknown>;
}

const CODE = /^\d{6}$/;

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Salted with the account, so a code's hash means nothing for any other. */
function hashOf(account: string, code: string): Promise<string> {
  return sha256Hex(`${account}:${code}`);
}

/**
 * `{ send: true, link: true }` emails a link to the caller's own address
 * while it is unproven, answering `{ sent }`: false while one went in the
 * last minute, after five in an hour, after its owner said it was not them,
 * or with nothing to confirm. `{ send: true }` alone emails a code, for
 * older apps, and `{ code }` answers `{ proved }`.
 *
 * `{ change: address }` puts a new address on the account in place of the
 * unproven one and emails it a link: `{ changed: true, sent }`, or
 * `{ changed: false, reason }` (change_unproven_email's answer).
 */
export async function proveEmail(
  bearer: string | null,
  payload: unknown,
  deps: Deps,
): Promise<Reply> {
  const jwt = bearer?.replace(/^Bearer\s+/i, '').trim();
  const caller = jwt ? await deps.callerId(jwt) : null;
  if (!caller) return { status: 401, body: { error: 'Sign in first.' } };

  const { send, code, link, change } = (payload ?? {}) as {
    send?: unknown;
    code?: unknown;
    link?: unknown;
    change?: unknown;
  };

  if (typeof code === 'string' && CODE.test(code.trim())) {
    return {
      status: 200,
      body: { proved: await deps.finish(caller, await hashOf(caller, code.trim())) },
    };
  }
  if (typeof change === 'string') {
    const reason = await deps.change(caller, change.trim());
    if (reason !== 'changed') return { status: 200, body: { changed: false, reason } };
    return { status: 200, body: { changed: true, sent: await sendLink(caller, deps) } };
  }
  if (send !== true) return { status: 400, body: { error: 'Send, or a code.' } };
  if (link === true) return { status: 200, body: { sent: await sendLink(caller, deps) } };

  const fresh = deps.newCode();
  const address = await deps.start(caller, await hashOf(caller, fresh), false);
  if (!address) return { status: 200, body: { sent: false } };
  return { status: 200, body: { sent: await deps.sendEmail(address, confirmEmail(fresh)) } };
}

async function sendLink(account: string, deps: Deps): Promise<boolean> {
  const token = deps.newToken();
  const code = deps.newCode();
  const address = await deps.start(
    account,
    await hashOf(account, token),
    true,
    await hashOf(account, code),
  );
  if (!address) return false;
  return deps.sendEmail(address, confirmLinkEmail(proveLinks(deps.siteUrl, account, token), code));
}
