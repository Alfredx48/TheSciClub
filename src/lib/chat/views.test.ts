import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { announcePostViewsChanged, bumpPostViews, usePostViews } from '@/lib/chat/views';

const db = vi.hoisted(() => ({
  member: true,
  rows: [] as { post_id: string; view_count: number | string }[],
  error: null as { message: string } | null,
  calls: [] as string[][],
  hold: null as Promise<void> | null,
}));
vi.mock('@/lib/account', () => ({
  useAccount: () => (db.member ? { status: 'member', userId: 'me' } : { status: 'guest' }),
}));
vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    rpc: (_name: string, args: { post_ids: string[] }) => ({
      abortSignal: async () => {
        db.calls.push(args.post_ids);
        const result = {
          data: db.rows.filter((row) => args.post_ids.includes(row.post_id)),
          error: db.error,
        };
        if (db.hold) await db.hold;
        return result;
      },
    }),
  }),
}));
beforeEach(() => {
  db.member = true;
  db.rows = [];
  db.error = null;
  db.calls = [];
  db.hold = null;
});

describe('post views', () => {
  it('loads counts beyond the database row cap', async () => {
    const ids = Array.from({ length: 1001 }, (_, n) => `post-${n}`);
    db.rows = ids.map((id) => ({ post_id: id, view_count: 1 }));
    const { result } = renderHook(() => usePostViews(ids));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(db.calls.map((ids) => ids.length)).toEqual([500, 500, 1]);
    expect(result.current.byPost.size).toBe(1001);
    expect(result.current.byPost.get('post-1000')).toBe(1);
  });
  it('reads each post once and keeps real zeroes as well as positive counts', async () => {
    db.rows = [
      { post_id: 'one', view_count: 0 },
      { post_id: 'two', view_count: '3' },
    ];
    const { result } = renderHook(() => usePostViews(['two', 'one', 'two']));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(db.calls).toEqual([['one', 'two']]);
    expect([...result.current.byPost]).toEqual([
      ['one', 0],
      ['two', 3],
    ]);
  });

  it('refreshes after the read marker is saved', async () => {
    db.rows = [{ post_id: 'one', view_count: 0 }];
    const { result } = renderHook(() => usePostViews(['one']));
    await waitFor(() => {
      expect(result.current.byPost.get('one')).toBe(0);
    });
    db.rows = [{ post_id: 'one', view_count: 1 }];
    act(() => {
      announcePostViewsChanged();
    });
    await waitFor(() => {
      expect(result.current.byPost.get('one')).toBe(1);
    });
    expect(db.calls).toHaveLength(2);
  });

  it("after a vote or reaction on Home's seeded cards, reads only that post's count again", async () => {
    // home_feed brought every count: no read on opening (20261207090000).
    const initial = new Map([
      ['one', 4],
      ['two', 9],
    ]);
    const { result } = renderHook(() => usePostViews(['one', 'two'], { initial }));
    expect(result.current.byPost.get('one')).toBe(4);
    await act(() => Promise.resolve());
    expect(db.calls).toEqual([]);
    // The upvote counted a view on 'one'; 'two' moved too, but nothing here touched it.
    db.rows = [
      { post_id: 'one', view_count: 5 },
      { post_id: 'two', view_count: 10 },
    ];
    act(() => {
      announcePostViewsChanged(['one', 'elsewhere']);
    });
    await waitFor(() => {
      expect(result.current.byPost.get('one')).toBe(5);
    });
    expect(db.calls).toEqual([['one']]);
    expect(result.current.byPost.get('two')).toBe(9);
    // A post not on this screen reads nothing; an unnamed change (a topic's
    // read-through) still reads every count.
    act(() => {
      announcePostViewsChanged(['elsewhere']);
    });
    act(() => {
      announcePostViewsChanged();
    });
    await waitFor(() => {
      expect(result.current.byPost.get('two')).toBe(10);
    });
    expect(db.calls).toEqual([['one'], ['one', 'two']]);
    // And a view seen on Home after it still adds one to what was read.
    act(() => {
      bumpPostViews(['two']);
    });
    expect(result.current.byPost.get('two')).toBe(11);
  });

  it('keeps the counts drawn while it reads them again', async () => {
    db.rows = [{ post_id: 'one', view_count: 4 }];
    const { result } = renderHook(() => usePostViews(['one']));
    await waitFor(() => {
      expect(result.current.byPost.get('one')).toBe(4);
    });
    let release: () => void = () => undefined;
    db.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    db.rows = [{ post_id: 'one', view_count: 5 }];
    act(() => {
      announcePostViewsChanged();
    });
    await waitFor(() => {
      expect(db.calls).toHaveLength(2);
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.byPost.get('one')).toBe(4);
    await act(async () => {
      release();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.byPost.get('one')).toBe(5);
    });
  });

  it('ignores an older view refresh after a second vote or a feed replacement', async () => {
    const { result, rerender } = renderHook((initial) => usePostViews(['one'], { initial }), {
      initialProps: new Map([['one', 1]]),
    });
    for (const replace of [false, true]) {
      let release: () => void = () => undefined;
      db.hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      db.rows = [{ post_id: 'one', view_count: 2 }];
      act(() => {
        announcePostViewsChanged(['one']);
      });
      db.hold = null;
      if (replace) {
        rerender(new Map([['one', 4]]));
      } else {
        db.rows = [{ post_id: 'one', view_count: 3 }];
        await act(async () => {
          announcePostViewsChanged(['one']);
          await Promise.resolve();
        });
      }
      await act(async () => {
        release();
        await Promise.resolve();
      });
      expect(result.current.byPost.get('one')).toBe(replace ? 4 : 3);
    }
  });

  it('does not invent zero counts when the database refuses the read', async () => {
    db.error = { message: 'unavailable' };
    const { result } = renderHook(() => usePostViews(['one']));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.byPost.has('one')).toBe(false);
  });

  it('ignores a late response after the displayed posts change', async () => {
    let release: () => void = () => undefined;
    db.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    db.rows = [{ post_id: 'old', view_count: 8 }];
    const { result, rerender } = renderHook(({ id }) => usePostViews([id]), {
      initialProps: { id: 'old' },
    });
    db.hold = null;
    db.rows = [{ post_id: 'new', view_count: 2 }];
    rerender({ id: 'new' });
    await waitFor(() => {
      expect(result.current.byPost.get('new')).toBe(2);
    });
    await act(async () => {
      release();
      await Promise.resolve();
    });
    expect([...result.current.byPost]).toEqual([['new', 2]]);
  });

  it('does not query outside membership or with no posts', async () => {
    db.member = false;
    const { result } = renderHook(() => usePostViews(['one']));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    renderHook(() => usePostViews([]));
    expect(db.calls).toEqual([]);
  });
});
