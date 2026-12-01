import { useCallback, useEffect, useState } from 'react';
import { describeError } from '@/lib/describe-error';
import { getSupabase } from '@/lib/supabase';
import type { StatsPeriod } from '@/routes/admin/club-stats';

/**
 * Who comes back after joining, for Admin → Stats (20261130120000). Counts
 * only. A step or week counts only members old enough to have had it.
 */

export interface ComebackFunnel {
  accounts: number;
  reachedHome: number;
  /** Members at least a week old… */
  weekOld: number;
  /** …active again after their first day, within the week… */
  cameBack: number;
  /** …and who posted, messaged, RSVPed or checked in that week. */
  joinedIn: number;
  /** Of those who came back, the ones at least four weeks old… */
  monthOld: number;
  /** …active again in days 7 to 28. */
  stayed: number;
}

export interface RetentionWeek {
  week: number;
  /** Members of the month who have finished this week. */
  of: number;
  active: number;
}

export interface RetentionMonth {
  /** The first of the month, in California. */
  month: string;
  joined: number;
  weeks: RetentionWeek[];
}

export interface Comeback {
  period: StatsPeriod;
  funnel: ComebackFunnel;
  /** Newest month first, six of them. */
  retention: RetentionMonth[];
}

export function useComeback(period: StatsPeriod) {
  const [data, setData] = useState<Comeback | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data: result, error: failed } = (await getSupabase().rpc('admin_club_comeback', {
      period,
    })) as { data: Comeback | null; error: Parameters<typeof describeError>[0] | null };
    if (failed || !result) {
      setError(
        failed
          ? describeError(failed, 'Could not load who comes back.')
          : 'Could not load who comes back.',
      );
      return;
    }
    setData(result);
    setError(null);
  }, [period]);

  useEffect(() => {
    void load();
  }, [load]);

  return { comeback: data, error, reload: load };
}

/** "Oct 2026". */
export function monthLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    year: 'numeric',
  });
}
