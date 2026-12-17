import { useEffect, useState } from 'react';
import { useAccount } from '@/lib/account';
import type { Failure } from '@/lib/describe-error';
import { afterFirstContent } from '@/lib/page-speed';
import { onForgetSharedReads } from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';

/**
 * Confirming your email once you are in (the owner, 2026-11-04;
 * 20261104110000). Somebody who joined with a code, or with an invite link at
 * another address, confirms it from Me with a code emailed there.
 */

const CHANGED = 'sci:email-proved';

let asked: { memberId: string; address: Promise<string | null> } | null = null;

/*
 * "Nothing to confirm" is remembered on the device for a week (2026-12-07):
 * an address is marked unproven only when the account is made
 * (20261104110000), so once proved it stays proved, and asking on every
 * opening cost every member a request. An address still to confirm is never
 * remembered: it is asked each session, as before.
 */
const PROVED_KEY = 'club:email-proved';
export const PROVED_FOR_MS = 7 * 86_400_000;

function knownProved(memberId: string): boolean {
  try {
    const kept = JSON.parse(localStorage.getItem(PROVED_KEY) ?? 'null') as {
      memberId?: unknown;
      at?: unknown;
    } | null;
    return (
      kept?.memberId === memberId &&
      typeof kept.at === 'number' &&
      Date.now() - kept.at < PROVED_FOR_MS
    );
  } catch {
    return false;
  }
}

function rememberProved(memberId: string): void {
  try {
    localStorage.setItem(PROVED_KEY, JSON.stringify({ memberId, at: Date.now() }));
  } catch {
    // Private browsing: asked again next time.
  }
}

function forgetProved(): void {
  try {
    localStorage.removeItem(PROVED_KEY);
  } catch {
    // Nothing kept.
  }
}

/** The address to confirm, or null. Read once a session, shared. */
function unprovenEmail(memberId: string): Promise<string | null> {
  if (asked?.memberId !== memberId && knownProved(memberId)) {
    asked = { memberId, address: Promise.resolve(null) };
  }
  if (asked?.memberId !== memberId) {
    const address = (async () => {
      try {
        const { data, error } = (await getSupabase().rpc('my_unproven_email')) as {
          data: unknown;
          error: Failure | null;
        };
        if (error) return null;
        if (typeof data === 'string') return data;
        rememberProved(memberId);
        return null;
      } catch {
        // Unknown asks nothing: the nudge is worth less than a wrong one.
        return null;
      }
    })();
    asked = { memberId, address };
  }
  return asked.address;
}

/** Null while there is nothing to confirm, or while asking. */
export function useUnprovenEmail(ready: () => Promise<void> = afterFirstContent): string | null {
  const account = useAccount();
  const memberId = account.status === 'member' ? account.userId : null;
  const [state, setState] = useState<{ memberId: string; address: string | null } | null>(null);

  useEffect(() => {
    if (!memberId) return;
    let live = true;
    let reminder: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      clearTimeout(reminder);
      void unprovenEmail(memberId).then((address) => {
        if (live) setState({ memberId, address });
      });
    };
    if (asked?.memberId === memberId) {
      read();
    } else {
      void ready().then(() => {
        if (!live) return;
        // The Home reminder can wait for the cards. Explicit email changes
        // and the joining screen still check immediately.
        if (window.location.pathname === '/home') reminder = setTimeout(read, 1800);
        else read();
      });
    }
    window.addEventListener(CHANGED, read);
    return () => {
      live = false;
      clearTimeout(reminder);
      window.removeEventListener(CHANGED, read);
    };
  }, [memberId, ready]);

  return memberId && state?.memberId === memberId ? state.address : null;
}

/**
 * The address to confirm, asked now and not shared: the last screen of
 * joining, for somebody who joined by email with a code (the owner,
 * 2026-12-07: "We verify the emailed code as the last screen"). Null for
 * nothing to confirm, and on any failure.
 */
export async function unprovenEmailNow(): Promise<string | null> {
  try {
    const { data, error } = (await getSupabase().rpc('my_unproven_email')) as {
      data: unknown;
      error: Failure | null;
    };
    return !error && typeof data === 'string' ? data : null;
  } catch {
    return null;
  }
}

export interface EmailProof {
  address: string;
  /** Its owner tapped This was not me: only another address moves on. */
  declined: boolean;
}

/**
 * The last screen of joining, read now and not shared (the owner,
 * 2026-12-08; 20261208160000): the address waiting for its link, null when
 * there is nothing to confirm, 'failed' when it could not be read.
 */
export async function emailProofNow(): Promise<EmailProof | null | 'failed'> {
  try {
    const { data, error } = (await getSupabase().rpc('my_email_proof')) as {
      data: unknown;
      error: Failure | null;
    };
    if (error) return 'failed';
    if (data === null) return null;
    const { address, declined } = (data ?? {}) as { address?: unknown; declined?: unknown };
    if (typeof address !== 'string') return 'failed';
    return { address, declined: declined === true };
  } catch {
    return 'failed';
  }
}

/**
 * Emails a link to the address (the owner, 2026-12-08: "With e-mails let's
 * use links"); 'wait' when one went in the last minute, too many lately, or
 * its owner said it was not them.
 */
export async function sendEmailLink(): Promise<'sent' | 'wait' | 'failed'> {
  try {
    const result = await getSupabase().functions.invoke<{ sent?: unknown }>('prove-email', {
      body: { send: true, link: true },
    });
    if (result.error) return 'failed';
    return result.data?.sent === true ? 'sent' : 'wait';
  } catch {
    return 'failed';
  }
}

export type EmailChange = 'sent' | 'unsent' | 'bad' | 'same' | 'blocked' | 'taken' | 'failed';

/** Puts a new address in place of the unproven one, and emails it the link. */
export async function changeUnprovenEmail(address: string): Promise<EmailChange> {
  try {
    const result = await getSupabase().functions.invoke<{
      changed?: unknown;
      sent?: unknown;
      reason?: unknown;
    }>('prove-email', { body: { change: address.trim() } });
    if (result.error) return 'failed';
    if (result.data?.changed === true) return result.data.sent === true ? 'sent' : 'unsent';
    const reason = result.data?.reason;
    return reason === 'bad' || reason === 'same' || reason === 'blocked' || reason === 'taken'
      ? reason
      : 'failed';
  } catch {
    return 'failed';
  }
}

/** The emailed link's page, signed in or not: the link itself is the proof. */
export async function proveEmailByLink(
  account: string,
  token: string,
): Promise<'proved' | 'done' | 'gone' | 'failed'> {
  try {
    const { data, error } = (await getSupabase().rpc('prove_email_by_link', {
      p_account: account,
      p_token: token,
    })) as { data: unknown; error: Failure | null };
    if (error) return 'failed';
    if (data === 'proved' || data === 'done' || data === 'gone') {
      if (data !== 'gone') recheckUnprovenEmail();
      return data;
    }
    return 'failed';
  } catch {
    return 'failed';
  }
}

/** This was not me: true when a waiting link was ended. */
export async function declineEmailProof(
  account: string,
  token: string,
): Promise<'declined' | 'nothing' | 'failed'> {
  try {
    const { data, error } = (await getSupabase().rpc('decline_email_proof', {
      p_account: account,
      p_token: token,
    })) as { data: unknown; error: Failure | null };
    if (error) return 'failed';
    return data === true ? 'declined' : 'nothing';
  } catch {
    return 'failed';
  }
}

/** Emails a code; false when one went in the last minute, or too many lately. */
export async function sendEmailCode(): Promise<'sent' | 'wait' | 'failed'> {
  try {
    const result = await getSupabase().functions.invoke<{ sent?: unknown }>('prove-email', {
      body: { send: true },
    });
    if (result.error) return 'failed';
    return result.data?.sent === true ? 'sent' : 'wait';
  } catch {
    return 'failed';
  }
}

export async function confirmEmailCode(code: string): Promise<'proved' | 'refused' | 'failed'> {
  try {
    const result = await getSupabase().functions.invoke<{ proved?: unknown }>('prove-email', {
      body: { code: code.replace(/\D/g, '') },
    });
    if (result.error) return 'failed';
    if (result.data?.proved !== true) return 'refused';
    recheckUnprovenEmail();
    return 'proved';
  } catch {
    return 'failed';
  }
}

/** Asks again: after a code, or a reset link, which proves it too (20261104120000). */
export function recheckUnprovenEmail(): void {
  asked = null;
  forgetProved();
  window.dispatchEvent(new Event(CHANGED));
}

/** For tests, and on sign-out / account change. */
export function forgetUnprovenEmail(): void {
  asked = null;
  forgetProved();
}

onForgetSharedReads(forgetUnprovenEmail);
