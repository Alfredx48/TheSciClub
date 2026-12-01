import { useEffect, useState } from 'react';
import { getSupabase } from '@/lib/supabase';

/**
 * Experiments (20261201100000): a screen, notification or email in two
 * versions. A is what the club does now; B is the change being tried.
 *
 * To add one: build version B behind `useVariant('<key>')` (or the server's
 * my_variant for an email or notification), then list the switch here. Only
 * listed switches can be started in Admin → Stats → Experiments, so nothing is
 * started that the code does not read. Never for legal text, consent,
 * blocking, reporting, privacy settings, or a less accessible version.
 */
export interface ExperimentSwitch {
  key: string;
  /** What it changes, as an administrator would say it. */
  name: string;
  /** Version A, what happens now. */
  a: string;
  /** Version B, the change. */
  b: string;
}

export const SWITCHES: readonly ExperimentSwitch[] = [];

export type Variant = 'a' | 'b';

const asked = new Map<string, Promise<Variant>>();

/** This account's version, asked once a session; A when anything fails. */
export function fetchVariant(key: string): Promise<Variant> {
  let answer = asked.get(key);
  if (!answer) {
    answer = Promise.resolve(getSupabase().rpc('my_variant', { p_switch: key }))
      .then(({ data, error }): Variant => (!error && data === 'b' ? 'b' : 'a'))
      .catch(() => 'a' as const);
    asked.set(key, answer);
  }
  return answer;
}

/**
 * This account's version of an experiment: null until known, so a screen can
 * wait rather than show A and then change. Asking counts the member as having
 * seen it, so ask only where version B would show.
 */
export function useVariant(key: string): Variant | null {
  const [variant, setVariant] = useState<Variant | null>(null);
  useEffect(() => {
    let live = true;
    void fetchVariant(key).then((v) => {
      if (live) setVariant(v);
    });
    return () => {
      live = false;
    };
  }, [key]);
  return variant;
}
