import { logAddress } from '@/lib/visit-log';
import type { ReadStats } from '@/routes/admin/read-stats';
import { getSupabase } from './supabase';

/**
 * Reads the club's own speed and error log (log-worker/), which asks the database whether this
 * administrator's sign-in may read the admin site. Its answers have the shapes of the database's
 * functions of the same names.
 */
export const readCloudflare: ReadStats = async (name, args) => {
  const failed = (message: string, code = '') => ({ data: null, error: { message, code } });
  const address = logAddress();
  if (!address) return failed('this copy of the admin site has no log to read (VITE_VISIT_LOG)');
  const { data } = await getSupabase().auth.getSession();
  if (!data.session) return failed('sign in again');
  const asked = new URLSearchParams(
    Object.entries(args).map(([key, value]) => [key.replace(/^p_/, ''), String(value)]),
  );
  try {
    const response = await fetch(`${address}/stats/${name}?${asked.toString()}`, {
      headers: { Authorization: `Bearer ${data.session.access_token}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status === 403) return failed('the log did not accept your sign-in', '403');
    if (!response.ok) return failed(`the log answered ${String(response.status)}`);
    return { data: await response.json(), error: null };
  } catch {
    return failed('the log at Cloudflare did not answer');
  }
};
