import { useCallback, useEffect, useState } from 'react';
import { useStaffVersion } from '@/lib/club-partners';
import { describeError, describeThrown, type Failure } from '@/lib/describe-error';
import { useKeptRead } from '@/lib/kept-reads';
import { getSupabase } from '@/lib/supabase';

/**
 * Me's standing and capability lookups in one request (`my_me_summary`,
 * 20261207091000): who invited the member, invite permissions, organizations
 * they represent, partner status and connect permission. Falls back to the
 * five individual RPCs on a database before that migration.
 */

interface MeSummaryRow {
  invited_by: string | null;
  can_invite: boolean;
  unlimited: boolean;
  organizations: string[] | null;
  is_partner: boolean;
  can_connect: boolean;
}

export interface MeSummaryState {
  invitedBy: string | null;
  canInvite: boolean;
  unlimited: boolean;
  organizationIds: ReadonlySet<string>;
  isPartner: boolean;
  canConnect: boolean;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

const EMPTY_ORGS: ReadonlySet<string> = new Set();

const INITIAL = {
  invitedBy: null as string | null,
  canInvite: false,
  unlimited: false,
  organizationIds: EMPTY_ORGS,
  isPartner: false,
  canConnect: false,
  loading: true,
  error: null as string | null,
};

async function loadLegacySummary(signal: AbortSignal): Promise<{
  invitedBy: string | null;
  canInvite: boolean;
  unlimited: boolean;
  organizationIds: ReadonlySet<string>;
  isPartner: boolean;
  canConnect: boolean;
  error: string | null;
}> {
  const supabase = getSupabase();
  const [inviter, perms, orgs, partner, connect] = (await Promise.all([
    supabase.rpc('my_invited_by').abortSignal(signal),
    supabase.rpc('my_invite_permissions').abortSignal(signal),
    supabase.rpc('my_organizations').abortSignal(signal),
    supabase.rpc('i_am_partner').abortSignal(signal),
    supabase.rpc('i_can_connect').abortSignal(signal),
  ])) as [
    { data: string | null; error: Failure | null },
    { data: { can_invite: boolean; unlimited: boolean }[] | null; error: Failure | null },
    { data: string[] | null; error: Failure | null },
    { data: boolean | null; error: Failure | null },
    { data: boolean | null; error: Failure | null },
  ];
  const row = perms.data?.[0];
  return {
    invitedBy: inviter.error ? null : (inviter.data ?? null),
    canInvite: perms.error ? false : (row?.can_invite ?? false),
    unlimited: perms.error ? false : (row?.unlimited ?? false),
    organizationIds: orgs.error ? EMPTY_ORGS : new Set(orgs.data ?? []),
    isPartner: partner.error ? false : Boolean(partner.data),
    canConnect: connect.error ? false : Boolean(connect.data),
    error: perms.error
      ? describeError(perms.error, 'Could not load your invite permissions.')
      : null,
  };
}

export function useMeSummary(memberId: string | null): MeSummaryState {
  const [state, setState] = useState({ memberId: null as string | null, ...INITIAL });
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);
  const kept = useKeptRead();
  // Being made staff or removed changes partner, connect and invite answers.
  const staffVersion = useStaffVersion();

  useEffect(() => {
    const controller = new AbortController();
    const aborted = () => controller.signal.aborted;
    if (!memberId) {
      setState({ memberId, ...INITIAL, loading: false });
      return;
    }
    const read = `${memberId}:${staffVersion}#${revision}`;
    if (kept.fresh(read)) return;
    const landed = kept.start(read);
    setState((current) =>
      current.memberId === memberId ? current : { memberId, ...INITIAL, loading: true },
    );

    void (async () => {
      try {
        const { data, error } = (await getSupabase()
          .rpc('my_me_summary')
          .abortSignal(controller.signal)) as {
          data: MeSummaryRow | null;
          error: Failure | null;
        };
        if (aborted()) return;
        if (error?.code === 'PGRST202') {
          const fallback = await loadLegacySummary(controller.signal);
          if (aborted()) return;
          setState({ memberId, ...fallback, loading: false });
          if (!fallback.error) landed();
          return;
        }
        if (error) {
          setState({
            memberId,
            ...INITIAL,
            loading: false,
            error: describeError(error, 'Could not load your invite permissions.'),
          });
          return;
        }
        setState({
          memberId,
          invitedBy: data?.invited_by ?? null,
          canInvite: Boolean(data?.can_invite),
          unlimited: Boolean(data?.unlimited),
          organizationIds: new Set(data?.organizations ?? []),
          isPartner: Boolean(data?.is_partner),
          canConnect: Boolean(data?.can_connect),
          loading: false,
          error: null,
        });
        landed();
      } catch (e) {
        if (aborted()) return;
        setState({
          memberId,
          ...INITIAL,
          loading: false,
          error: describeThrown(e, 'Could not load your invite permissions.'),
        });
      }
    })();

    return () => {
      controller.abort();
    };
  }, [memberId, staffVersion, revision, kept]);

  // Never draw the previous account's permissions during sign-in.
  const current = state.memberId === memberId ? state : INITIAL;
  return {
    invitedBy: current.invitedBy,
    canInvite: current.canInvite,
    unlimited: current.unlimited,
    organizationIds: current.organizationIds,
    isPartner: current.isPartner,
    canConnect: current.canConnect,
    loading: current.loading,
    error: current.error,
    reload,
  };
}
