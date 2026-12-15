import { useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { getSupabase } from '@/lib/supabase';

/**
 * /t/:code, the short link in a notification text (20261215110000, the
 * owner, 2026-12-15): asks where the code goes and opens it there, where the
 * page itself decides who may see it (signed out, the sign-in comes first).
 * A code that is not one, or is over 30 days old, opens the notifications.
 */
export default function TextLinkPage() {
  const { code = '' } = useParams();
  const [to, setTo] = useState<string | null>(null);

  useEffect(() => {
    const run = { cancelled: false };
    void (async () => {
      const { data, error } = (await getSupabase().rpc('text_link', { p_code: code })) as {
        data: unknown;
        error: unknown;
      };
      if (run.cancelled) return;
      // Only a path in the app, never another site.
      const path = !error && typeof data === 'string' && /^\/[^/\\]/.test(data) ? data : null;
      setTo(path ?? '/notifications');
    })();
    return () => {
      run.cancelled = true;
    };
  }, [code]);

  return to ? <Navigate to={to} replace /> : null;
}
