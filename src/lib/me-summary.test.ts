import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetPartnerTitles } from '@/lib/club-partners';
import { keptReadsStale } from '@/lib/kept-reads';
import { useMeSummary } from '@/lib/me-summary';

const db = vi.hoisted(() => ({
  rpcs: [] as string[],
  responses: new Map<string, { data: unknown; error: unknown }>(),
}));

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    rpc: (name: string) => ({
      abortSignal: () => {
        db.rpcs.push(name);
        return Promise.resolve(db.responses.get(name) ?? { data: null, error: null });
      },
    }),
  }),
}));

beforeEach(() => {
  keptReadsStale();
  db.rpcs = [];
  db.responses = new Map([
    [
      'my_me_summary',
      {
        data: {
          invited_by: 'NorCal SCI',
          can_invite: true,
          unlimited: true,
          organizations: ['org-1'],
          is_partner: true,
          can_connect: true,
        },
        error: null,
      },
    ],
  ]);
});

describe('useMeSummary', () => {
  it('calls my_me_summary once and never calls the five legacy RPCs', async () => {
    const { result } = renderHook(() => useMeSummary('u1'));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(db.rpcs).toEqual(['my_me_summary']);
    expect(result.current.invitedBy).toBe('NorCal SCI');
    expect(result.current.canInvite).toBe(true);
    expect(result.current.unlimited).toBe(true);
    expect([...result.current.organizationIds]).toEqual(['org-1']);
    expect(result.current.isPartner).toBe(true);
    expect(result.current.canConnect).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it('re-reads when partner status is invalidated', async () => {
    const { result } = renderHook(() => useMeSummary('u1'));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    db.responses.set('my_me_summary', {
      data: {
        invited_by: 'NorCal SCI',
        can_invite: false,
        unlimited: false,
        organizations: [],
        is_partner: false,
        can_connect: false,
      },
      error: null,
    });
    act(() => {
      forgetPartnerTitles();
    });
    await waitFor(() => {
      expect(result.current.isPartner).toBe(false);
    });
    expect(db.rpcs).toEqual(['my_me_summary', 'my_me_summary']);
  });

  it('falls back to the five legacy RPCs when my_me_summary is not yet deployed', async () => {
    db.responses = new Map([
      ['my_me_summary', { data: null, error: { code: 'PGRST202', message: 'not found' } }],
      ['my_invited_by', { data: 'Dana', error: null }],
      ['my_invite_permissions', { data: [{ can_invite: true, unlimited: false }], error: null }],
      ['my_organizations', { data: [], error: null }],
      ['i_am_partner', { data: false, error: null }],
      ['i_can_connect', { data: false, error: null }],
    ]);
    const { result } = renderHook(() => useMeSummary('u1'));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.invitedBy).toBe('Dana');
    expect(result.current.canInvite).toBe(true);
    expect(result.current.unlimited).toBe(false);
    expect(result.current.isPartner).toBe(false);
    expect(result.current.canConnect).toBe(false);
    expect(result.current.error).toBeNull();
  });
});
