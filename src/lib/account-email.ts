import type { User, UserIdentity } from '@supabase/supabase-js';
import { useCallback, useEffect, useState } from 'react';
import { describeError, describeThrown } from '@/lib/describe-error';
import { useKeptRead } from '@/lib/kept-reads';
import { phoneSignInEnabled } from '@/lib/phone-sign-in';
import { siteOrigin } from '@/lib/site-origin';
import { getSupabase } from '@/lib/supabase';

/**
 * The account's own email, on Me.
 *
 * Changing it, adding one to an account that began with a phone number, and
 * using the address Google already gave are all `updateUser({ email })`:
 * Supabase keeps the old address until the new one is confirmed, and with
 * secure email change on it sends a link to both inboxes. The password goes
 * through the same emailed-link path as Forgot password (sendPasswordReset in
 * auth-email.ts), so nothing here ever asks for the old one.
 */

/** Added to the link in the confirmation email so Me can say it came back. */
export const EMAIL_RETURN_PARAM = 'email';

export type Result = { ok: true } | { ok: false; error: string };

export interface SignInDetails {
  /** The confirmed address, or null for an account that has none yet. */
  email: string | null;
  /** An address waiting for its link to be opened. */
  pendingEmail: string | null;
  pendingEmailSentAt?: number | null;
  /** Google's address, when Google is linked and has given one. */
  googleAddress: string | null;
  providers: { google: UserIdentity | null; apple: UserIdentity | null; email: boolean };
  /** The number Auth has confirmed, for "Text me a code" (lib/phone-sign-in.ts), and its identity. */
  signInPhone?: { number: string; identity: UserIdentity | null } | null;
}

function identityEmail(identity: UserIdentity | null): string | null {
  const email: unknown = identity?.identity_data?.email;
  return typeof email === 'string' && email ? email : null;
}

/** An address a link has been sent to and not yet opened: a change, or a first address. */
function pendingAddress(user: User, confirmed: boolean): string | null {
  if (user.new_email) return user.new_email;
  if (user.email && !confirmed) return user.email;
  return null;
}

/** What the signed-in account has, read from the auth user, not from the member row. */
export function readSignInDetails(user: User): SignInDetails {
  const identities = user.identities ?? [];
  const google = identities.find((i) => i.provider === 'google') ?? null;
  const apple = identities.find((i) => i.provider === 'apple') ?? null;
  const confirmed = Boolean(user.email) && Boolean(user.email_confirmed_at);
  const phone = identities.find((i) => i.provider === 'phone') ?? null;
  return {
    signInPhone:
      user.phone && user.phone_confirmed_at ? { number: user.phone, identity: phone } : null,
    email: confirmed ? (user.email ?? null) : null,
    pendingEmail: pendingAddress(user, confirmed),
    pendingEmailSentAt:
      Date.parse((user.new_email ? user.email_change_sent_at : user.confirmation_sent_at) ?? '') ||
      null,
    googleAddress: identityEmail(google),
    providers: { google, apple, email: identities.some((i) => i.provider === 'email') },
  };
}

export async function loadSignInDetails(): Promise<
  { ok: true; details: SignInDetails } | { ok: false; error: string }
> {
  const { data, error } = await getSupabase().auth.getUser();
  if (error) return { ok: false, error: describeError(error, 'Could not check your sign-in.') };
  return { ok: true, details: readSignInDetails(data.user) };
}

/**
 * How many ways in remain if `without` were taken off. A number counts only
 * while VITE_PHONE_SIGN_IN is on: without it there is no screen to use it on.
 */
export function waysIn(details: SignInDetails, without?: 'google' | 'apple' | 'phone'): number {
  let count = 0;
  if (phoneSignInEnabled() && details.signInPhone && without !== 'phone') count += 1;
  if (details.providers.google && without !== 'google') count += 1;
  if (details.providers.apple && without !== 'apple') count += 1;
  if (details.email) count += 1;
  return count;
}

function redirect(): string {
  return `${siteOrigin()}/me?${EMAIL_RETURN_PARAM}=changed`;
}

/** Sets or changes the address; a link goes to the new one (and the old, if there was one). */
export async function changeEmail(email: string): Promise<Result> {
  const { error } = await getSupabase().auth.updateUser(
    { email: email.trim().toLowerCase() },
    { emailRedirectTo: redirect() },
  );
  if (error?.code === 'email_exists') {
    return { ok: false, error: 'That email already belongs to another account.' };
  }
  return error
    ? { ok: false, error: describeError(error, 'The address was not changed. Try again.') }
    : { ok: true };
}

/** For a phone account: an address and a password at once; the link confirms the address. */
export async function addEmailAndPassword(email: string, password: string): Promise<Result> {
  const { error } = await getSupabase().auth.updateUser(
    { email: email.trim().toLowerCase(), password },
    { emailRedirectTo: redirect() },
  );
  return error
    ? { ok: false, error: describeError(error, 'The address was not added. Try again.') }
    : { ok: true };
}

/**
 * "This was not me" (auth-not-me/page.tsx): cancels the waiting address the
 * email was about. 'nothing' when the link was used, or nothing waits.
 */
export async function declineEmailChange(
  tokenHash: string,
): Promise<'declined' | 'nothing' | 'failed'> {
  try {
    const answer: { data: unknown; error: unknown } = await getSupabase().rpc(
      'decline_email_change',
      { p_token_hash: tokenHash },
    );
    const { data, error } = answer;
    if (error) return 'failed';
    return data === true ? 'declined' : 'nothing';
  } catch {
    return 'failed';
  }
}

/** Sends the confirmation link for a waiting address again. */
export async function resendEmailChange(email: string): Promise<Result> {
  const auth = getSupabase().auth;
  const { data, error: readError } = await auth.getUser();
  if (readError)
    return { ok: false, error: describeError(readError, 'Could not check your sign-in.') };
  const address = email.trim().toLowerCase();
  const { pendingEmail, email: confirmed } = readSignInDetails(data.user);
  if (pendingEmail?.toLowerCase() !== address) {
    return { ok: false, error: 'Your email details changed. Reload Me to check them.' };
  }

  // Resend looks up the current address and silently skips a pending first address.
  // Only repeat the signed-in update while that same change is still pending.
  if (!confirmed && data.user.new_email) return changeEmail(address);

  // For a pending replacement, Auth locates the account by its current inbox.
  const { error } = await auth.resend({
    type: confirmed ? 'email_change' : 'signup',
    email: confirmed ?? address,
    options: { emailRedirectTo: redirect() },
  });
  return error
    ? { ok: false, error: describeError(error, 'The email was not sent. Try again in a minute.') }
    : { ok: true };
}

export type SignInState =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | { status: 'ready'; details: SignInDetails };

/** The account's sign-in details, with a way to read them again after a change. */
export function useSignInDetails(): { state: SignInState; reload: () => void } {
  const [state, setState] = useState<SignInState>({ status: 'loading' });
  const [version, setVersion] = useState(0);
  const kept = useKeptRead();

  useEffect(() => {
    // A kept tab shown again within the minute (lib/kept-reads.ts).
    const read = String(version);
    if (kept.fresh(read)) return;
    const landed = kept.start(read);
    let cancelled = false;
    void loadSignInDetails()
      .catch((e: unknown) => ({
        ok: false as const,
        error: describeThrown(e, 'Could not check your sign-in.'),
      }))
      .then((result) => {
        if (cancelled) return;
        setState(
          result.ok
            ? { status: 'ready', details: result.details }
            : { status: 'error', error: result.error },
        );
        if (result.ok) landed();
      });
    return () => {
      cancelled = true;
    };
  }, [version, kept]);

  const reload = useCallback(() => {
    setVersion((v) => v + 1);
  }, []);
  return { state, reload };
}
