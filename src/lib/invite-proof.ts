import { getSupabase } from '@/lib/supabase';

/**
 * Proving the address an invite went to, for somebody signed in at another
 * (20261102040000, function prove-invite), or for a number refused at sign-up,
 * which has no session yet (20261202233000): the right code puts the number on
 * the invite, and texting a code to join then goes through.
 */

/** False only when the call failed: the answer never says if a code was sent. */
export async function askForInviteCode(email: string): Promise<boolean> {
  // Not destructured: the client types the result's data as `any`.
  const result = await getSupabase().functions.invoke('prove-invite', { body: { email } });
  return !result.error;
}

export async function proveInviteCode(code: string): Promise<'proved' | 'refused' | 'failed'> {
  const result = await getSupabase().functions.invoke<{ proved?: unknown }>('prove-invite', {
    body: { code },
  });
  if (result.error) return 'failed';
  return result.data?.proved === true ? 'proved' : 'refused';
}

/** As askForInviteCode, for a number refused at sign-up. */
export async function askForNumberInviteCode(phone: string, email: string): Promise<boolean> {
  const result = await getSupabase().functions.invoke('prove-invite', { body: { phone, email } });
  return !result.error;
}

export async function proveNumberInviteCode(
  phone: string,
  code: string,
): Promise<'proved' | 'refused' | 'failed'> {
  const result = await getSupabase().functions.invoke<{ proved?: unknown }>('prove-invite', {
    body: { phone, code },
  });
  if (result.error) return 'failed';
  return result.data?.proved === true ? 'proved' : 'refused';
}
