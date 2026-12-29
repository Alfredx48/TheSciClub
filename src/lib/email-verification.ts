import { getSupabase } from '@/lib/supabase';

export type Verification = 'done' | 'other' | 'invalid' | 'changed';

/** A confirmation must never install a different account's session. Spend
 * the code without adopting the returned credentials, then read our own user. */
export async function verifyAddressCode(
  pending: string,
  inbox: 'current' | 'new',
  token: string,
): Promise<Verification> {
  const auth = getSupabase().auth;
  const {
    data: { user },
    error,
  } = await auth.getUser();
  if (error || !user) return 'changed';
  const waiting = user.new_email ?? (!user.email_confirmed_at && user.email);
  if (!waiting || waiting !== pending) return 'changed';
  const email = inbox === 'current' ? user.email : waiting;
  if (!email || (inbox === 'current' && !user.new_email)) return 'changed';
  const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/auth/v1/verify`, {
    method: 'POST',
    headers: {
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, token, type: user.new_email ? 'email_change' : 'signup' }),
  });
  if (!response.ok) return 'invalid';
  const result = (await response.json()) as {
    user?: { id: string };
    msg?: string;
    message?: string;
  };
  if (result.user && result.user.id !== user.id) return 'changed';
  const { data: updated } = await auth.getUser();
  if (updated.user?.id !== user.id) return 'changed';
  if (updated.user.email === pending && updated.user.email_confirmed_at && !updated.user.new_email)
    return 'done';
  if (
    user.email &&
    user.new_email &&
    updated.user.new_email === pending &&
    (result.msg || result.message)
  )
    return 'other';
  return 'invalid';
}

/** Only a recovery OTP makes supabase-js emit PASSWORD_RECOVERY. The reset
 * page still requires that event and the matching session. */
export async function verifyResetCode(address: string, token: string): Promise<Verification> {
  const auth = getSupabase().auth;
  const email = address.trim().toLowerCase();
  const {
    data: { session },
    error,
  } = await auth.getSession();
  if (error || (session && session.user.email?.toLowerCase() !== email)) return 'changed';
  const result = await auth.verifyOtp({ type: 'recovery', email, token });
  if (result.error || !result.data.session || result.data.user?.email?.toLowerCase() !== email)
    return 'invalid';
  return 'done';
}
