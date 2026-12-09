import { getSupabase } from '@/lib/supabase';

/**
 * Whether Welcome back has an account to send a code or link to, asked before
 * anything is sent (the owner, 2026-12-08: "First check if the number or email
 * is in the system then send a code if it is"). See 20261208170000.
 *
 * `null` when the answer could not be had (offline, or a database from before
 * the check): the send goes ahead as before, and Auth's own refusal is shown.
 */
export async function signInAccountExists(
  by: { phone: string } | { email: string },
): Promise<boolean | null> {
  try {
    const answer: { data: unknown; error: unknown } = await getSupabase().rpc(
      'sign_in_account_exists',
      'phone' in by ? { p_phone: by.phone } : { p_email: by.email },
    );
    const { data, error } = answer;
    return error || typeof data !== 'boolean' ? null : data;
  } catch {
    return null;
  }
}
