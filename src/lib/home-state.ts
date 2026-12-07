import { useEffect, useState } from 'react';
import { useAccount } from '@/lib/account';
import { readOwnRow } from '@/lib/own-row';
import { onDirectoryChanged, onForgetSharedReads } from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';

/**
 * The signed-in member's city and state, read via the shared own-row read so
 * screens do not issue a second `members` select. Null until read, for nobody
 * signed in, or when it could not be read: then nothing is marked.
 */

export interface Home {
  city: string | null;
  state: string | null;
}

let shared: { userId: string; home: Home | null } | null = null;
let inFlight: { userId: string; read: Promise<Home | null> } | null = null;

function forgetHome(): void {
  shared = null;
  inFlight = null;
}

onForgetSharedReads(forgetHome);
onDirectoryChanged(forgetHome);

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null);

function readHome(userId: string): Promise<Home | null> {
  if (shared?.userId === userId) return Promise.resolve(shared.home);
  if (inFlight?.userId === userId) return inFlight.read;
  const read = (async () => {
    try {
      const own = await readOwnRow(['city', 'state']);
      if (own) {
        if (own.error) return null;
        const home = own.row ? { city: text(own.row.city), state: text(own.row.state) } : null;
        shared = { userId, home };
        return home;
      }
      const { data } = await getSupabase()
        .from('members')
        .select('city, state')
        .eq('id', userId)
        .maybeSingle();
      const home = data ? { city: text(data.city), state: text(data.state) } : null;
      shared = { userId, home };
      return home;
    } catch {
      return null;
    }
  })();
  inFlight = { userId, read };
  void read.finally(() => {
    if (inFlight?.read === read) inFlight = null;
  });
  return read;
}

export function useHome(): Home | null {
  const account = useAccount();
  const userId = account.status === 'member' ? account.userId : null;
  const [home, setHome] = useState<Home | null>(shared?.userId === userId ? shared.home : null);

  useEffect(() => {
    if (!userId) {
      setHome(null);
      return;
    }
    let cancelled = false;
    void readHome(userId).then((read) => {
      if (!cancelled) setHome(read);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  return home;
}

export function useHomeState(): string | null {
  return useHome()?.state ?? null;
}
