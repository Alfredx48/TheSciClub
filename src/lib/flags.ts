import { useEffect, useState } from 'react';
import { getSupabase } from '@/lib/supabase';

/**
 * Rollouts (20261201110000): a feature switched on a little at a time from
 * Admin → Stats → Rollouts, with no release: off, administrators only, some
 * members, or everybody. Switching it off takes it away at once.
 *
 * To add one: put the feature behind `useFlag('<key>')` and list it here.
 * Only listed flags show in Rollouts. Until a flag is set, it is off.
 */
export interface Flag {
  key: string;
  /** What it turns on, as an administrator would say it. */
  name: string;
}

export const FLAGS: readonly Flag[] = [];

let asked: Promise<Record<string, boolean>> | null = null;

/** Every flag for this account, asked once a session; all off when anything fails. */
export function fetchFlags(): Promise<Record<string, boolean>> {
  asked ??= Promise.resolve(getSupabase().rpc('my_flags'))
    .then(({ data, error }) =>
      !error && data && typeof data === 'object' ? (data as Record<string, boolean>) : {},
    )
    .catch(() => ({}));
  return asked;
}

/** Ask again, after an administrator changes a flag. */
export function forgetFlags() {
  asked = null;
}

/** Whether a flag is on for this account: null until known, so nothing flickers on. */
export function useFlag(key: string): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void fetchFlags().then((flags) => {
      if (live) setOn(flags[key] === true);
    });
    return () => {
      live = false;
    };
  }, [key]);
  return on;
}
