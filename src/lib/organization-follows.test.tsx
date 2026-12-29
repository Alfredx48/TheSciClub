import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TabReadVersionContext } from '@/lib/kept-reads';
import { useOrganizationFollows } from '@/lib/organization-follows';
import { forgetSharedReads, membershipChanged } from '@/lib/shared-reads';

const api = vi.hoisted(() => ({
  member: 'me',
  fail: false,
  reject: false,
  delay: Promise.resolve(),
  reads: [] as string[],
  calls: [] as string[],
  answer: 'joined',
  requests: [] as { organization_id: string }[],
}));

vi.mock('@/lib/account', () => ({
  useAccount: () => ({ status: api.member ? 'member' : 'paused', userId: api.member }),
}));
vi.mock('@/lib/announce', () => ({ useAnnounce: () => () => undefined }));
vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    from: (table: string) => {
      const data = table === 'organization_join_requests' ? api.requests : [];
      const chain = {
        select: () => chain,
        eq: () => chain,
        abortSignal: async () => {
          api.reads.push(table);
          await api.delay;
          return { data, error: api.fail && table === 'organization_join_requests' ? {} : null };
        },
      };
      return chain;
    },
    rpc: (name: string) => {
      api.calls.push(name);
      return Promise.resolve({
        data: api.answer,
        error: api.reject
          ? { code: 'P0001', message: 'This organization is not taking members.' }
          : null,
      });
    },
  }),
}));

beforeEach(() => {
  api.member = 'me';
  api.fail = false;
  api.reject = false;
  api.delay = Promise.resolve();
  api.reads = [];
  api.calls = [];
  api.answer = 'joined';
  api.requests = [];
});

async function ready() {
  const view = renderHook(() => useOrganizationFollows());
  await waitFor(() => {
    expect(view.result.current.loading).toBe(false);
  });
  return view;
}

describe('joining an organization', () => {
  it('makes a member of an open one', async () => {
    const { result } = await ready();
    act(() => {
      result.current.toggle('o1');
    });
    await waitFor(() => {
      expect(api.calls).toEqual(['join_organization']);
    });
    expect(result.current.following.has('o1')).toBe(true);
    expect(result.current.requested.has('o1')).toBe(false);
  });

  it('only asks of one that approves first', async () => {
    api.answer = 'requested';
    const { result } = await ready();
    act(() => {
      result.current.toggle('o1');
    });
    await waitFor(() => {
      expect(result.current.requested.has('o1')).toBe(true);
    });
    expect(result.current.following.has('o1')).toBe(false);
  });

  it('takes back a request', async () => {
    api.requests = [{ organization_id: 'o1' }];
    const { result } = await ready();
    await waitFor(() => {
      expect(result.current.requested.has('o1')).toBe(true);
    });
    act(() => {
      result.current.toggle('o1');
    });
    await waitFor(() => {
      expect(api.calls).toEqual(['leave_organization']);
    });
    expect(result.current.requested.has('o1')).toBe(false);
  });
});

it('shares reads, optimistic changes, withdrawals and rollbacks across screens', async () => {
  const a = await ready();
  const b = await ready();
  expect(api.reads).toHaveLength(2);
  api.reject = true;
  act(() => {
    a.result.current.toggle('o');
  });
  expect(b.result.current.following.has('o')).toBe(true);
  await waitFor(() => {
    expect(a.result.current.error).toContain('not taking members');
  });
  expect(b.result.current.error).toBeNull();
  await settleAction(() => {
    window.dispatchEvent(new Event('online'));
  });
  expect(a.result.current.error).toBeNull();
  expect(a.result.current.following.size).toBe(0);
  api.reject = false;
  api.answer = 'requested';
  await settleAction(() => {
    b.result.current.toggle('o');
  });
  expect(a.result.current.requested.has('o')).toBe(true);
  api.reject = true;
  await settleAction(() => {
    a.result.current.toggle('o');
  });
  expect(b.result.current.requested.has('o')).toBe(true);
  api.reject = false;
  await settleAction(() => {
    a.result.current.toggle('o');
  });
  expect(b.result.current.requested.size).toBe(0);
  api.answer = 'joined';
  await settleAction(() => {
    a.result.current.toggle('o');
  });
  expect(b.result.current.following.has('o')).toBe(true);
  await settleAction(() => {
    b.result.current.toggle('o');
  });
  expect(a.result.current.following.size).toBe(0);
  expect(api.reads).toHaveLength(4);
});

it('keeps the last good pair on failure, retries and expires at 30 seconds', async () => {
  api.requests = [{ organization_id: 'o' }];
  const a = await ready();
  api.requests = [];
  api.fail = true;
  await settleAction(() => {
    window.dispatchEvent(new Event('online'));
  });
  expect(a.result.current.error).toBeTruthy();
  expect(a.result.current.requested.has('o')).toBe(true);
  api.fail = false;
  await ready();
  await waitFor(() => {
    expect(a.result.current.requested.size).toBe(0);
  });
  expect(api.reads).toHaveLength(6);
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 30001);
  try {
    await ready();
    expect(api.reads).toHaveLength(8);
  } finally {
    now.mockRestore();
  }
});

it('ignores a delayed answer across a switch and drops data on loss of access', async () => {
  let release: () => void = () => undefined;
  api.delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  api.requests = [{ organization_id: 'old' }];
  const a = renderHook(() => useOrganizationFollows());
  api.member = 'second';
  api.requests = [{ organization_id: 'new' }];
  api.delay = Promise.resolve();
  a.rerender();
  await waitFor(() => {
    expect(a.result.current.requested.has('new')).toBe(true);
  });
  await settleAction(() => {
    release();
  });
  expect([...a.result.current.requested]).toEqual(['new']);
  api.member = '';
  a.rerender();
  expect(a.result.current.requested.size).toBe(0);
});

it('refreshes an active tab, protects newer writes and ignores a late answer after logout', async () => {
  let version = 0;
  const a = renderHook(() => useOrganizationFollows(), {
    wrapper: ({ children }) => (
      <TabReadVersionContext.Provider value={version}>{children}</TabReadVersionContext.Provider>
    ),
  });
  await waitFor(() => {
    expect(a.result.current.loading).toBe(false);
  });
  let release: () => void = () => undefined;
  api.delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  version++;
  a.rerender();
  expect(api.reads).toHaveLength(4);
  await settleAction(() => {
    a.result.current.toggle('o');
  });
  await settleAction(() => {
    release();
  });
  expect(a.result.current.following.has('o')).toBe(true);
  api.delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  api.requests = [{ organization_id: 'old' }];
  version++;
  a.rerender();
  api.member = '';
  a.rerender();
  act(() => {
    forgetSharedReads();
  });
  await settleAction(() => {
    release();
  });
  expect(a.result.current.following.size + a.result.current.requested.size).toBe(0);
});

it('rebuilds a still-active account after a block and supersedes an obsolete check-in read', async () => {
  const a = await ready();
  api.requests = [{ organization_id: 'new' }];
  await settleAction(() => {
    forgetSharedReads();
  });
  expect(a.result.current.requested.has('new')).toBe(true);
  let release: () => void = () => undefined;
  api.delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  act(() => {
    window.dispatchEvent(new Event('online'));
  });
  await settleAction(() => {
    a.result.current.toggle('o');
  });
  expect(api.calls).toEqual(['join_organization']);
  api.delay = Promise.resolve();
  api.requests = [];
  await settleAction(() => {
    membershipChanged();
  });
  await settleAction(() => {
    release();
  });
  expect(a.result.current.requested.size).toBe(0);
});

it('replaces a hung initial request on reconnect', async () => {
  let release: () => void = () => undefined;
  api.delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  const a = renderHook(() => useOrganizationFollows());
  api.delay = Promise.resolve();
  api.requests = [{ organization_id: 'new' }];
  await settleAction(() => {
    window.dispatchEvent(new Event('online'));
  });
  await settleAction(() => {
    release();
  });
  expect(a.result.current.requested.has('new')).toBe(true);
});

async function settleAction(action: () => void) {
  await act(async () => {
    action();
    await Promise.resolve();
  });
}
