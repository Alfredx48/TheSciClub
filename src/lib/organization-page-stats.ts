import { useEffect, useState } from 'react';
import { firstThisVisit } from '@/lib/event-views';
import { getSupabase } from '@/lib/supabase';

/**
 * Visits to an organization's page (the owner, 2026-12-10; 20261210230000):
 * counted once per visit, by member and Pacific day, and shown to the club's
 * administrators and the organization's org admins as counts only. An org
 * admin's own visits are not counted.
 */

export function useRecordOrganizationView(organizationId: string | null, signedIn: boolean) {
  useEffect(() => {
    if (!organizationId || !signedIn || !firstThisVisit(`organization:${organizationId}`)) return;
    void Promise.resolve(
      getSupabase().rpc('record_organization_view', { p_organization: organizationId }),
    ).catch(() => null);
  }, [organizationId, signedIn]);
}

export interface OrganizationPageStats {
  visits7: number;
  visitors7: number;
  visits30: number;
  visitors30: number;
  visitsAll: number;
  visitorsAll: number;
  /** The first day any organization's visits were counted, "2026-12-10". */
  countingSince: string | null;
  /** Members who joined it, and who left it, in the last 30 days. */
  joined30: number;
  left30: number;
}

type Row = Record<keyof OrganizationPageStats, number | string | null>;

export function useOrganizationPageStats(
  organizationId: string,
  allowed: boolean,
): OrganizationPageStats | null {
  const [stats, setStats] = useState<OrganizationPageStats | null>(null);
  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    void Promise.resolve(
      getSupabase().rpc('organization_page_stats', { p_organization: organizationId }),
    )
      .then((result) => {
        const { data, error } = result as { data: Row | null; error: unknown };
        if (cancelled || error || !data) return;
        setStats({
          visits7: Number(data.visits7),
          visitors7: Number(data.visitors7),
          visits30: Number(data.visits30),
          visitors30: Number(data.visitors30),
          visitsAll: Number(data.visitsAll),
          visitorsAll: Number(data.visitorsAll),
          countingSince: typeof data.countingSince === 'string' ? data.countingSince : null,
          joined30: Number(data.joined30),
          left30: Number(data.left30),
        });
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [organizationId, allowed]);
  return stats;
}
