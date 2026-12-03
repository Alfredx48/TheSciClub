/**
 * The rules of prove-invite, with every outside thing passed in so the rules
 * can be tested.
 */

import { proofEmail } from './compose.ts';

export interface Deps {
  /** The signed-in caller's id for this bearer token, or null. */
  callerId(jwt: string): Promise<string | null>;
  /** True when a code should be emailed (start_invite_proof). */
  start(account: string, email: string, codeHash: string): Promise<boolean>;
  /** True when the code was right and the invite is theirs (finish_invite_proof). */
  finish(account: string, codeHash: string): Promise<boolean>;
  /** As start, for a number refused at sign-up (start_number_invite_proof). */
  startForNumber(number: string, email: string, codeHash: string): Promise<boolean>;
  /** True when the code was right and the number is on the invite now. */
  finishForNumber(number: string, codeHash: string): Promise<boolean>;
  sendEmail(to: string, email: { subject: string; text: string; html: string }): Promise<boolean>;
  /** Six random digits. */
  newCode(): string;
  now(): number;
  wait(ms: number): Promise<void>;
}

export interface Reply {
  status: number;
  body: Record<string, unknown>;
}

/**
 * No answer comes sooner than this. Sending an email takes time, so without it
 * how long the answer took would say whether the address is on the list.
 */
export const SLOWEST_SEND_MS = 2_000;

const CODE = /^\d{6}$/;

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Salted with the account, so a code's hash means nothing for any other. */
function hashOf(account: string, code: string): Promise<string> {
  return sha256Hex(`${account}:${code}`);
}

/** For a number, salted with it and marked apart from any account's. */
function numberHashOf(number: string, code: string): Promise<string> {
  return sha256Hex(`number:${number}:${code}`);
}

/** A US number as Auth keeps it: 1 and ten digits. Ten digits get the 1. */
export function usNumber(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 32) return null;
  const digits = value.replace(/\D/g, '');
  if (/^1\d{10}$/.test(digits)) return digits;
  if (/^\d{10}$/.test(digits)) return `1${digits}`;
  return null;
}

function looksLikeEmail(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 254 && /^\S+@\S+\.\S+$/.test(value.trim());
}

/**
 * A number refused at sign-up (20261202233000): no account yet, so no session.
 * `{ phone, email }` emails the address a code if it has an invite nobody has
 * claimed; `{ phone, code }` puts the number on that invite. The same answers,
 * in the same time, whatever the address.
 */
async function proveForNumber(number: string, payload: unknown, deps: Deps): Promise<Reply> {
  const { email, code } = (payload ?? {}) as { email?: unknown; code?: unknown };
  if (typeof code === 'string' && CODE.test(code)) {
    return {
      status: 200,
      body: { proved: await deps.finishForNumber(number, await numberHashOf(number, code)) },
    };
  }
  if (!looksLikeEmail(email)) return { status: 400, body: { error: 'An address or a code.' } };
  const started = deps.now();
  const address = email.trim();
  const fresh = deps.newCode();
  if (await deps.startForNumber(number, address, await numberHashOf(number, fresh))) {
    await deps.sendEmail(address, proofEmail(fresh, number.slice(-4)));
  }
  await deps.wait(Math.max(0, SLOWEST_SEND_MS - (deps.now() - started)));
  return { status: 200, body: { sent: true } };
}

export async function proveInvite(
  bearer: string | null,
  payload: unknown,
  deps: Deps,
): Promise<Reply> {
  const phone = ((payload ?? {}) as { phone?: unknown }).phone;
  if (phone !== undefined) {
    const number = usNumber(phone);
    if (!number) return { status: 400, body: { error: 'A US mobile number.' } };
    return proveForNumber(number, payload, deps);
  }

  const jwt = bearer?.replace(/^Bearer\s+/i, '').trim();
  const caller = jwt ? await deps.callerId(jwt) : null;
  if (!caller) return { status: 401, body: { error: 'Sign in first.' } };

  const { email, code } = (payload ?? {}) as { email?: unknown; code?: unknown };

  if (typeof code === 'string' && CODE.test(code)) {
    return { status: 200, body: { proved: await deps.finish(caller, await hashOf(caller, code)) } };
  }

  if (!looksLikeEmail(email)) return { status: 400, body: { error: 'An address or a code.' } };

  // The same answer, in the same time, whether or not this address is on the
  // list, and whether or not the email went: a failure is ours to read.
  const started = deps.now();
  const address = email.trim();
  const fresh = deps.newCode();
  if (await deps.start(caller, address, await hashOf(caller, fresh))) {
    await deps.sendEmail(address, proofEmail(fresh));
  }
  await deps.wait(Math.max(0, SLOWEST_SEND_MS - (deps.now() - started)));
  return { status: 200, body: { sent: true } };
}
