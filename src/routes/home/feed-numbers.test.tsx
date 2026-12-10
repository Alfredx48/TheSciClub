import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountContext } from '@/lib/account-context';
import { bumpPostViews } from '@/lib/chat/views';
import { keptReadsStale } from '@/lib/kept-reads';

/**
 * End-to-end regression test for Finding 3b: when `home_feed` includes
 * opening-post numbers, Home renders scores, views, likes and reactions with
 * zero per-post metadata queries, still applies `+1` bumps from
 * `chat_mark_posts_seen`, and lazily loads liker names only when the
 * "Who upvoted" sheet opens.
 */

const db = vi.hoisted(() => ({
  rpcs: [] as string[],
  tables: [] as string[],
  likeQueries: [] as unknown[],
  reactionQueries: [] as unknown[],
  feed: [] as unknown[],
  likersByPost: new Map<string, { post_id: string; member_id: string }[]>(),
  reactionsByPost: new Map<string, { target_id: string; member_id: string; emoji: string }[]>(),
  authors: new Map<string, Record<string, unknown>>(),
}));

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    rpc: (name: string) => {
      db.rpcs.push(name);
      const reply = () => {
        if (name === 'home_feed') return Promise.resolve({ data: db.feed, error: null });
        if (name === 'my_survey') return Promise.resolve({ data: null, error: null });
        if (name === 'unseen_notification_count') return Promise.resolve({ data: 0, error: null });
        return Promise.resolve({ data: [], error: null });
      };
      return {
        abortSignal: reply,
        then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
          reply().then(resolve, reject),
      };
    },
    from: (table: string) => {
      db.tables.push(table);
      let eqValue: string | undefined;
      let inValues: string[] = [];
      const resolve = () => {
        const ids = eqValue !== undefined ? [eqValue] : inValues;
        if (table === 'chat_post_likes') {
          db.likeQueries.push(eqValue ?? inValues);
          return Promise.resolve({
            data: ids.flatMap((id) => db.likersByPost.get(id) ?? []),
            error: null,
          });
        }
        if (table === 'chat_post_reactions') {
          db.reactionQueries.push(eqValue ?? inValues);
          return Promise.resolve({
            data: ids.flatMap((id) => db.reactionsByPost.get(id) ?? []),
            error: null,
          });
        }
        if (table === 'chat_authors') {
          return Promise.resolve({
            data: ids.flatMap((id) => {
              const author = db.authors.get(id);
              return author ? [author] : [];
            }),
            error: null,
          });
        }
        return Promise.resolve({ data: [], error: null });
      };
      const query = {
        select: () => query,
        eq: (_col: string, val: unknown) => {
          eqValue = typeof val === 'string' ? val : undefined;
          return query;
        },
        in: (_col: string, vals: unknown[]) => {
          inValues = vals.filter((v): v is string => typeof v === 'string');
          return query;
        },
        order: () => query,
        range: () => query,
        limit: () => query,
        is: () => query,
        not: () => query,
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
        abortSignal: resolve,
        then: (onFulfilled: (v: unknown) => unknown, onRejected?: (r: unknown) => unknown) =>
          resolve().then(onFulfilled, onRejected),
      };
      return query;
    },
    channel: () => ({
      on: () => ({ subscribe: () => ({}) }),
      subscribe: () => ({}),
    }),
    removeChannel: () => Promise.resolve('ok'),
  }),
}));

vi.mock('@/lib/session', () => ({
  useSession: () => ({ status: 'signed-in', userId: 'me' }),
}));

vi.mock('@/lib/notifications', () => ({
  useUnseenNotifications: () => ({ count: 0, refresh: () => undefined }),
}));

vi.mock('@/routes/home/use-profile-ask', () => ({
  useDeferredProfileAsk: () => ({ ask: null, notNow: () => undefined }),
}));

vi.mock('@/routes/home/profile-card', () => ({
  ProfileCard: () => null,
}));

vi.mock('@/routes/home/survey-card', () => ({
  SurveyCard: () => null,
}));

const { default: HomePage } = await import('@/routes/home/page');

function renderHome() {
  return render(
    <AccountContext.Provider
      value={{
        status: 'member',
        userId: 'me',
        isAdmin: false,
        displayName: 'Alex',
      }}
    >
      <MemoryRouter initialEntries={['/home']}>
        <Routes>
          <Route path="/home" element={<HomePage />} />
        </Routes>
      </MemoryRouter>
    </AccountContext.Provider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  keptReadsStale();
  db.rpcs = [];
  db.tables = [];
  db.likeQueries = [];
  db.reactionQueries = [];
  db.likersByPost = new Map([
    [
      'open-1',
      [
        { post_id: 'open-1', member_id: 'kerry' },
        { post_id: 'open-1', member_id: 'me' },
      ],
    ],
  ]);
  db.reactionsByPost = new Map([
    [
      'open-1',
      [
        { target_id: 'open-1', member_id: 'kerry', emoji: '❤️' },
        { target_id: 'open-1', member_id: 'me', emoji: '❤️' },
      ],
    ],
  ]);
  db.authors = new Map([
    [
      'kerry',
      {
        id: 'kerry',
        display_name: 'Kerry',
        photo_path: null,
        photo_alt: null,
        avatar_color: null,
        level_range: 'T1–T6',
        exact_level: null,
        is_admin: false,
        has_profile: true,
      },
    ],
    [
      'me',
      {
        id: 'me',
        display_name: 'Alex',
        photo_path: null,
        photo_alt: null,
        avatar_color: null,
        level_range: 'C5–C8',
        exact_level: null,
        is_admin: false,
        has_profile: true,
      },
    ],
  ]);
  db.feed = [
    {
      id: 'topic-1',
      room_id: 'bowel',
      room: {
        id: 'bowel',
        name: 'Bowel management',
        description: 'Everyday routines',
        category: 'Health',
        icon: 'heart',
        sort_order: 1,
        opened_at: '2026-09-01T00:00:00Z',
        show_in_home: true,
        created_by: null,
      },
      title: 'Morning routine question',
      author_id: 'kerry',
      created_at: '2026-12-06T10:00:00Z',
      last_post_at: '2026-12-06T10:00:00Z',
      reply_count: 0,
      is_question: true,
      ord: 0,
      previews: [],
      author: db.authors.get('kerry'),
      opening: [
        {
          id: 'open-1',
          topic_id: 'topic-1',
          author_id: 'kerry',
          body: 'What works best for you?',
          attachments: [],
          created_at: '2026-12-06T10:00:00Z',
          removed_at: null,
          removed_by_admin: false,
          edited_at: null,
          reply_to: null,
          link_preview: null,
          anonymous: false,
          by_asker: true,
          organization_author_id: null,
          score: 3,
          my_vote: 1,
          boost: null,
          view_count: 7,
          like_count: 2,
          my_like: true,
          reaction_counts: [{ emoji: '❤️', count: 2 }],
          my_reactions: ['❤️'],
        },
      ],
      replies: [],
    },
  ];
});

describe('Home first load with embedded home_feed numbers', () => {
  it('draws score, views, likes and reactions with zero per-post metadata requests, bumps views locally, and loads liker names only when opened', async () => {
    const user = userEvent.setup();
    renderHome();

    expect(
      await screen.findByRole('link', { name: /Morning routine question/ }),
    ).toBeInTheDocument();
    // The card can be found before React has run its effects, and a bump in that gap
    // is lost when the counts are seeded after it: let them run first (2026-12-10).
    await act(() => Promise.resolve());
    expect(screen.getByText('7 views')).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'Score 3 on Morning routine question. Show who upvoted.',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'Upvoted Morning routine question. Press to take it back.',
      }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByRole('button', {
        name: /Love: 2 reactions on “Morning routine question”/,
      }),
    ).toHaveAttribute('aria-pressed', 'true');

    // No per-post metadata RPCs or table reads on first load.
    expect(db.rpcs).not.toContain('chat_post_scores');
    expect(db.rpcs).not.toContain('chat_post_view_counts');
    expect(db.tables).not.toContain('chat_post_likes');
    expect(db.tables).not.toContain('chat_post_reactions');

    // Batch 2's +1 bump on chat_mark_posts_seen still applies to seeded view counts.
    act(() => {
      bumpPostViews(['open-1']);
    });
    expect(screen.getByText('8 views')).toBeInTheDocument();
    expect(db.rpcs).not.toContain('chat_post_view_counts');

    // Opening "Who upvoted" lazily fetches chat_post_likes for only that post.
    await user.click(
      screen.getByRole('button', {
        name: 'Score 3 on Morning routine question. Show who upvoted.',
      }),
    );
    await waitFor(() => {
      expect(db.likeQueries).toEqual(['open-1']);
    });
    const likesDialog = screen.getByRole('dialog', { name: 'Who upvoted this' });
    expect(await within(likesDialog).findByRole('link', { name: 'Kerry' })).toBeInTheDocument();
    expect(within(likesDialog).getByRole('link', { name: 'Alex' })).toBeInTheDocument();
    await user.click(within(likesDialog).getByRole('button', { name: 'Close' }));

    // Opening "Who reacted" lazily fetches chat_post_reactions for only that post.
    await user.click(
      screen.getByRole('button', {
        name: /Love: 2 reactions on “Morning routine question”/,
      }),
    );
    await waitFor(() => {
      expect(db.reactionQueries).toEqual([['open-1']]);
    });
    const reactionsDialog = screen.getByRole('dialog', {
      name: 'Who reacted to “Morning routine question”',
    });
    expect(await within(reactionsDialog).findByText('Kerry')).toBeInTheDocument();
    expect(within(reactionsDialog).getByText('You')).toBeInTheDocument();
  });
});
