import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetSharedReads } from '@/lib/shared-reads';

const rpc = vi.hoisted(() => ({
  calls: [] as [string, unknown][],
  error: null as { message: string; code: string } | null,
}));
const blocks = vi.hoisted(() => ({
  /** Who each member has blocked, as the database would answer them. */
  of: new Map<string, string[]>(),
  reads: [] as string[],
}));
const account = vi.hoisted(() => ({ userId: 'kit' }));
vi.mock('@/lib/account', () => ({
  useAccount: () => ({ status: 'member', userId: account.userId }),
}));
vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    rpc: (name: string, args: unknown) => {
      rpc.calls.push([name, args]);
      return Promise.resolve({ data: null, error: rpc.error });
    },
    from: () => {
      let blocker = '';
      const query = {
        select: () => query,
        eq: (_column: string, id: string) => {
          blocker = id;
          return query;
        },
        order: () => query,
        abortSignal: () => query,
        overrideTypes: () => {
          blocks.reads.push(blocker);
          const data = (blocks.of.get(blocker) ?? []).map((id) => ({
            blocked_id: id,
            created_at: '2026-12-13T10:00:00Z',
          }));
          return Promise.resolve({ data, error: null });
        },
      };
      return query;
    },
  }),
}));

const { CANT_MESSAGE, blockExplainer, blockMember, unblockMember, useMyBlocks } = await import(
  '@/lib/blocks'
);

beforeEach(() => {
  rpc.calls = [];
  rpc.error = null;
  blocks.of = new Map([
    ['kit', ['bo']],
    ['ana', []],
  ]);
  blocks.reads = [];
  account.userId = 'kit';
});

describe('blockExplainer', () => {
  it('says what is hidden, what is refused, and who is told', () => {
    const said = blockExplainer('Bo').join(' ');
    expect(said).toContain("You won't see Bo's posts, replies, messages, likes or reactions");
    expect(said).toContain("including rooms and groups you share, and Bo won't see yours");
    expect(said).toContain('they still see what you write');
    expect(said).toContain('Neither of you can message the other');
    expect(said).toContain('Bo is not told.');
    expect(said).toContain('administrators are');
    expect(said).toContain('Me → Settings');
  });

  it('never says user', () => {
    expect(blockExplainer('Bo').join(' ')).not.toMatch(/\buser/i);
  });
});

describe('the writes', () => {
  it('block and unblock by member id', async () => {
    expect(await blockMember('bo')).toEqual({ ok: true, value: null });
    expect(await unblockMember('bo')).toEqual({ ok: true, value: null });
    expect(rpc.calls).toEqual([
      ['block_member', { member: 'bo' }],
      ['unblock_member', { member: 'bo' }],
    ]);
  });

  it('passes the database’s own sentence through', async () => {
    rpc.error = { message: 'You cannot block yourself.', code: '22023' };
    expect(await blockMember('me')).toEqual({ ok: false, error: 'You cannot block yourself.' });
  });
});

describe('CANT_MESSAGE', () => {
  it('is the neutral sentence the database refuses with', () => {
    expect(CANT_MESSAGE).toBe("You can't message this member.");
  });
});

describe('the refusal a blocked member sees', () => {
  it('reaches the composer as the database said it, and nothing more', async () => {
    const { describeError } = await import('@/lib/describe-error');
    expect(
      describeError(
        { message: CANT_MESSAGE, code: '42501' },
        {
          attempt: 'Your message was not sent.',
          refused: 'You cannot write in this conversation.',
        },
      ),
    ).toBe(CANT_MESSAGE);
  });
});

describe('who the member blocked, read once for every screen (2026-12-13)', () => {
  it('is read once, never shown to another member, and read again after a block', async () => {
    const first = renderHook(() => useMyBlocks());
    const second = renderHook(() => useMyBlocks());
    await waitFor(() => {
      expect([...first.result.current.ids]).toEqual(['bo']);
    });
    expect([...second.result.current.ids]).toEqual(['bo']);
    expect(blocks.reads).toEqual(['kit']);

    // A block from another device: the live frame forgets shared reads.
    blocks.of.set('kit', ['bo', 'cy']);
    forgetSharedReads();
    await waitFor(() => {
      expect([...first.result.current.ids]).toEqual(['bo', 'cy']);
    });
    expect([...second.result.current.ids]).toEqual(['bo', 'cy']);
    expect(blocks.reads).toEqual(['kit', 'kit']);
    first.unmount();
    second.unmount();

    // Somebody else signs in on the phone: nothing of the last member's shows.
    account.userId = 'ana';
    const next = renderHook(() => useMyBlocks());
    expect(next.result.current.loading).toBe(true);
    expect(next.result.current.blocked).toEqual([]);
    await waitFor(() => {
      expect(next.result.current.loading).toBe(false);
    });
    expect(next.result.current.blocked).toEqual([]);
    expect(blocks.reads).toEqual(['kit', 'kit', 'ana']);
  });
});
