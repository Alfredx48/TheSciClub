import { osOf, surface } from '@/lib/device-check';
import { getSupabase } from '@/lib/supabase';

/**
 * Notes that this member has the club open (note_here, 20261204170000), so
 * Admin → Members can show who is online now (the owner, 2026-12-03). About
 * once a minute, and only while the club is on screen: a tab in the
 * background, or the app put away, stops noting and drops off the list two
 * minutes later. Coming back notes at once.
 *
 * Silent, as the device check is: a failure waits for the next minute.
 * Somebody who is not an active member is asked for again NOT_YET_MS later.
 */

export const EVERY_MS = 60_000;
/** Coming back to the tab sooner than this after the last note sends nothing. */
export const SOON_MS = 30_000;
export const NOT_YET_MS = 10 * 60_000;

/** Started once from main.tsx, outside React, beside the device check. */
export function startHere(now: () => number = Date.now): () => void {
  const supabase = getSupabase();
  let asking = false;
  let last = 0;
  let notBefore = 0;

  function beat() {
    const at = now();
    if (asking || document.visibilityState !== 'visible') return;
    if (at - last < SOON_MS || at < notBefore) return;
    asking = true;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return;
      const result = (await supabase.rpc('note_here', {
        p_surface: surface(),
        p_os: osOf(navigator.userAgent, navigator.maxTouchPoints),
      })) as { data: unknown; error: unknown };
      if (result.error) return;
      last = at;
      if (result.data === false) notBefore = at + NOT_YET_MS;
    })()
      .catch(() => undefined)
      .finally(() => {
        asking = false;
      });
  }

  const { data: watch } = supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
      last = 0;
      notBefore = 0;
      if (event === 'SIGNED_IN') beat();
    }
  });
  const timer = window.setInterval(beat, EVERY_MS);
  document.addEventListener('visibilitychange', beat);
  beat();
  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', beat);
    watch.subscription.unsubscribe();
  };
}
