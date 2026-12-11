import { directoryChanged } from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';

/**
 * @usernames: 3 to 20 characters of lowercase letters, digits, "." and "_".
 *
 * The database is the judge of what is free or reserved (`username_available`);
 * this is the shape the field can check before asking, and the same shape the
 * `members_username_shape` check enforces.
 */

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;

/** What the box holds: lowercase, no "@", no spaces. */
export function normalizeUsername(typed: string): string {
  return typed.toLowerCase().replace(/^@/, '').replace(/\s+/g, '');
}

export function isValidUsername(name: string): boolean {
  return /^[a-z0-9._]{3,20}$/.test(name) && !/^[._]|[._]$|\.\./.test(name);
}

/** Up to five free names built from the person's name, best first. Empty if the call fails. */
export async function suggestUsernames(fullName: string): Promise<string[]> {
  const name = fullName.trim();
  if (!name) return [];
  const result = await getSupabase().rpc('suggest_usernames', { full_name: name });
  const names = result.data as unknown;
  if (result.error || !Array.isArray(names)) return [];
  return (names as string[]).slice(0, 5);
}

/** True / false from the database; null when it could not be asked. */
export async function usernameAvailable(name: string): Promise<boolean | null> {
  const result = await getSupabase().rpc('username_available', { name });
  const free = result.data as unknown;
  if (result.error || typeof free !== 'boolean') return null;
  return free;
}

/**
 * Holds the name for this account while it joins (20261211000000), so nobody
 * else can take it before the last step: the owner, 2026-12-11, was told at
 * the end that the name they had picked was taken. True when it is held,
 * false when it is taken, null when the club could not be asked (an older
 * database without the hold, or no connection): the step then goes on as it
 * did before holds, and the last step still refuses a taken name.
 */
export async function holdUsername(name: string): Promise<boolean | null> {
  const result = await getSupabase().rpc('hold_username', { name });
  const held = result.data as unknown;
  if (result.error || typeof held !== 'boolean') return null;
  return held;
}

/** Said when the name is taken or reserved; the two read alike on purpose. */
export const USERNAME_TAKEN = 'That username is taken.';

/** Changes the signed-in member's @name. The database refuses a taken or reserved one. */
export async function setMyUsername(
  name: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await getSupabase().rpc('set_my_username', { name });
  if (!error) {
    directoryChanged();
    return { ok: true };
  }
  if (error.code === '23505') return { ok: false, error: USERNAME_TAKEN };
  if (error.code === '22023') {
    return {
      ok: false,
      error: 'Use 3 to 20 lowercase letters, digits, dots or underscores.',
    };
  }
  return { ok: false, error: 'Your username was not changed. Try again.' };
}
