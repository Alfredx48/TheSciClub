import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getSupabase } from '@/lib/supabase';

/**
 * Where a notification text's code goes (20261215110000), or null when it is
 * not one, is over 30 days old, or would lead out of the app.
 */
export async function textLinkPath(code: string): Promise<string | null> {
  const { data, error } = (await getSupabase().rpc('text_link', { p_code: code })) as {
    data: unknown;
    error: unknown;
  };
  return !error && typeof data === 'string' && /^\/[^/\\]/.test(data) ? data : null;
}

/**
 * Texts link to /notifications?t=<code> (2026-12-15): an iPhone app from
 * before this opens its notifications and ignores the code; this one, and
 * the website, go on to what the text was about. A code that goes nowhere
 * leaves the notifications open, without it.
 */
export function useTextLinkCode(): void {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const code = params.get('t');
  useEffect(() => {
    if (!code) return;
    const run = { cancelled: false };
    void textLinkPath(code).then((path) => {
      if (run.cancelled) return;
      void navigate(path && !path.startsWith('/notifications') ? path : '/notifications', {
        replace: true,
      });
    });
    return () => {
      run.cancelled = true;
    };
  }, [code, navigate]);
}
