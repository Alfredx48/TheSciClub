import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Authors from '@/lib/chat/authors';
import type * as Likes from '@/lib/chat/likes';
import type * as Realtime from '@/lib/chat/realtime';
import type * as ChatRooms from '@/lib/chat/rooms';
import type * as Topics from '@/lib/chat/topics';
import type { ChatRoom, ChatTopic, RoomStats } from '@/lib/chat/types';
import RoomPage from '@/routes/chat/room-page';

/**
 * The reads are stubbed; `sortTopics` deliberately is not, so the order on
 * screen is the real function's and this file cannot assert its own
 * arithmetic. Its own tests are in src/lib/chat/topics.test.ts.
 */

const db = vi.hoisted(() => ({
  rooms: [] as ChatRoom[],
  topics: [] as ChatTopic[],
  stats: new Map<string, RoomStats>(),
  isAdmin: false,
  liked: [] as string[],
  likes: new Map<string, string[]>(),
  /** The posts whose likes are still being read. */
  likesLoading: new Set<string>(),
  hasMore: false,
  showMore: vi.fn(),
  catchUpChanged: false,
  catchUp: vi.fn(),
  reloadStats: vi.fn(),
  reloadOpeners: vi.fn(),
  reloadLikes: vi.fn(),
  realtime: null as Realtime.RealtimeRowsOptions | null,
}));

vi.mock('@/lib/chat/opening-posts', () => ({
  useTopicOpeningPosts: (ids: readonly string[]) => ({
    organizationByTopic: new Map(),
    byTopic: new Map(ids.map((id) => [id, `${id}-post`])),
    reload: db.reloadOpeners,
  }),
}));
vi.mock('@/lib/chat/likes', async (importOriginal) => ({
  ...(await importOriginal<typeof Likes>()),
  usePostLikes: () => ({
    byPost: db.likes,
    loading: db.likesLoading.size > 0,
    loadingFor: (id: string) => db.likesLoading.has(id),
    failure: null,
    toggle: (id: string) => {
      db.liked.push(id);
    },
    downvote: () => undefined,
    boost: () => undefined,
    isAdmin: false,
    scoreOf: (id: string) => ({
      score: (db.likes.get(id) ?? []).length,
      myVote: (db.likes.get(id) ?? []).includes('me') ? (1 as const) : (0 as const),
      boost: null,
    }),
    reload: db.reloadLikes,
  }),
}));

// Mutes read and write the club; the button has its own test.
vi.mock('@/lib/chat/mutes', () => ({
  useMute: () => ({ muted: null, busy: false, error: null, toggle: () => undefined }),
}));

vi.mock('@/lib/account', () => ({
  useAccount: () => ({
    status: 'member',
    userId: 'me',
    isAdmin: db.isAdmin,
    displayName: 'Alex',
  }),
}));

// Stubbed, and it has to be: `.env.local` points at the hosted project, so an
// unmocked subscription in a test opens a websocket to production. What the
// hook does is its own concern — the screen's job here is to hand it a refetch.
vi.mock('@/lib/chat/realtime', () => ({
  useRealtimeRows: (options: Realtime.RealtimeRowsOptions) => {
    db.realtime = options;
  },
}));

vi.mock('@/lib/chat/rooms', async (importOriginal) => ({
  ...(await importOriginal<typeof ChatRooms>()),
  useChatRooms: () => ({ rooms: db.rooms, loading: false, error: null, reload: () => undefined }),
  useRoomStats: () => ({ stats: db.stats, loading: false, reload: db.reloadStats }),
}));

vi.mock('@/lib/chat/topics', async (importOriginal) => ({
  ...(await importOriginal<typeof Topics>()),
  useRoomTopics: () => ({
    topics: db.topics,
    loading: false,
    error: null,
    reload: () => undefined,
    catchUp: () => {
      db.catchUp();
      return Promise.resolve(db.catchUpChanged);
    },
    hasMore: db.hasMore,
    loadingMore: false,
    showMore: db.showMore,
  }),
}));

vi.mock('@/lib/chat/authors', async (importOriginal) => ({
  ...(await importOriginal<typeof Authors>()),
  useChatAuthors: () => new Map(),
}));

const room = (o: Partial<ChatRoom> = {}): ChatRoom => ({
  id: 'bowel',
  name: 'Bowel management',
  description: 'The one nobody talks about anywhere else.',
  category: 'Body',
  icon: '◍',
  sortOrder: 1,
  showInHome: true,
  openedAt: '2026-09-01T10:00:00Z',
  createdBy: null,
  ...o,
});

const topic = (o: Partial<ChatTopic> & { id: string; title: string }): ChatTopic => ({
  roomId: 'bowel',
  authorId: 'a',
  createdAt: '2026-09-01T10:00:00Z',
  lastPostAt: '2026-09-01T10:00:00Z',
  replyCount: 0,
  viewCount: 0,
  unread: false,
  participantIds: [],
  ...o,
});

function renderRoom() {
  return render(
    <MemoryRouter initialEntries={['/chat/rooms/bowel']}>
      <Routes>
        <Route path="/chat/rooms/:roomId" element={<RoomPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  db.rooms = [room()];
  db.topics = [];
  db.stats = new Map();
  db.isAdmin = false;
  db.likes = new Map();
  db.likesLoading = new Set();
  db.hasMore = false;
  db.showMore.mockClear();
});

describe('a discussion room', () => {
  // The sentence /chat prints; and since 20260930000000 writing is as open
  // as reading, so there is no Join and the way to write is there at once.
  it('shows the whole history and the way to write, with no Join', () => {
    db.topics = [topic({ id: '1', title: 'Travelling with a bowel programme' })];
    renderRoom();
    expect(screen.getByText('Travelling with a bowel programme')).toBeInTheDocument();
    // At the top, typed into where it is.
    const ask = screen.getByRole('textbox', { name: 'Ask or post in Bowel management' });
    expect(
      ask.compareDocumentPosition(screen.getByText('Travelling with a bowel programme')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Join/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Leave' })).toBeNull();
    expect(screen.queryByText(/You are in this room/)).toBeNull();
  });

  // New posts retain both engagement counts in the room list.
  it('draws a topic row’s counts, including zero views', () => {
    db.topics = [
      topic({ id: 'a', title: 'Answered', replyCount: 2, viewCount: 0 }),
      topic({ id: 'b', title: 'Unread', replyCount: 0, viewCount: 0 }),
    ];
    renderRoom();
    const answered = screen.getByRole('link', { name: /Answered/ }).closest('article');
    expect(answered).toHaveTextContent(/2\s*replies/);
    expect(answered).toHaveTextContent(/0\s*views/);
    expect(answered).toHaveTextContent('Score 0');
    const unread = screen.getByRole('link', { name: /Unread/ }).closest('article');
    expect(unread).toHaveTextContent(/0\s*views/);
  });

  it('keeps the database’s order for Top, and sorts by activity, replies and views when asked', async () => {
    db.topics = [
      topic({ id: 'a', title: 'Older', replyCount: 9, viewCount: 1, lastPostAt: '2026-09-01' }),
      topic({ id: 'b', title: 'Newer', replyCount: 1, viewCount: 9, lastPostAt: '2026-09-09' }),
    ];
    renderRoom();
    // The topic rows only — the back link is a link too.
    const titles = () =>
      screen
        .getAllByRole('link')
        .filter((l) => l.getAttribute('href')?.includes('/topics/'))
        .map((l) => l.textContent);
    // Top is ranked by the database (20261118180000): the rows as read.
    expect(titles()[0]).toContain('Older');
    await userEvent.click(screen.getByRole('button', { name: 'Activity' }));
    expect(titles()[0]).toContain('Newer');
    await userEvent.click(screen.getByRole('button', { name: 'Replies' }));
    expect(titles()[0]).toContain('Older');
    await userEvent.click(screen.getByRole('button', { name: 'Views' }));
    expect(titles()[0]).toContain('Newer');
  });

  // Three zeros read as a room that failed rather than one that has not
  // started — and "open to all" is not true of a room that is shut.
  it('counts nothing until there is something to count', () => {
    db.stats = new Map([
      [
        'bowel',
        { topicCount: 0, questionCount: 0, replyCount: 0, viewCount: 0, lastActivityAt: null },
      ],
    ]);
    renderRoom();
    expect(screen.queryByText(/0 posts/)).toBeNull();
    expect(screen.queryByText(/open to all/i)).toBeNull();
  });

  // What is in it and when it was last active, and no member count: nobody
  // joins a room any more.
  it('counts once there is', () => {
    db.stats = new Map([
      [
        'bowel',
        {
          topicCount: 2,
          questionCount: 1,
          replyCount: 5,
          viewCount: 9,
          lastActivityAt: new Date(Date.now() - 2 * 86_400_000 - 5_000).toISOString(),
        },
      ],
    ]);
    renderRoom();
    expect(screen.getByText('2 posts (1 question) · 5 replies · 9 views')).toBeInTheDocument();
    expect(
      screen.getByText('Last activity 2 days ago · Open to all, full history'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/members/)).toBeNull();
  });

  // The select policy hides a closed room from a member, so anybody who can
  // see one is an administrator — and has to be told nobody else can.
  it('tells an administrator that nobody can see a closed room', () => {
    db.rooms = [room({ openedAt: null })];
    db.isAdmin = true;
    renderRoom();
    expect(screen.getByText(/This room is closed. No member can see it yet/)).toBeInTheDocument();
    // They can seed it before it opens.
    expect(screen.getByRole('textbox', { name: /Ask or post in/ })).toBeInTheDocument();
    expect(screen.queryByText(/open to all/i)).toBeNull();
  });

  it('invites the first topic rather than pretending there is activity', () => {
    renderRoom();
    expect(screen.getByText(/Nothing has been asked here yet/)).toBeInTheDocument();
    expect(screen.getByText(/Start the first topic/)).toBeInTheDocument();
  });

  it('says so when the room is not one the viewer can reach', () => {
    db.rooms = [];
    renderRoom();
    expect(screen.getByText(/There is no such room, or it is not open yet/)).toBeInTheDocument();
  });

  it('offers more topics only when there are more, and asks for them', async () => {
    db.topics = [topic({ id: '1', title: 'One' })];
    renderRoom();
    expect(screen.queryByRole('button', { name: 'Show more posts' })).toBeNull();
    db.hasMore = true;
    renderRoom();
    await userEvent.click(screen.getByRole('button', { name: 'Show more posts' }));
    expect(db.showMore).toHaveBeenCalledTimes(1);
  });

  it('labels the sort row as a sort, for sight and for screen readers', () => {
    renderRoom();
    const group = screen.getByRole('group', { name: 'Sort by' });
    expect(within(group).getByRole('button', { name: 'Activity' })).toBeInTheDocument();
  });
});

// The robots, 2026-11-04: a liked post drew "Like" until its likes were read.
it('never draws an upvote on an upvoted post before its votes are read', () => {
  db.topics = [topic({ id: '1', title: 'Travelling with a bowel programme' })];
  db.likes = new Map([['1-post', ['me']]]);
  db.likesLoading = new Set(['1-post']);
  const { rerender } = renderRoom();
  expect(screen.queryByRole('button', { name: /^Upvote/ })).toBeNull();
  for (const arrow of screen.getAllByRole('button', {
    name: 'Your vote on Travelling with a bowel programme is not known',
  })) {
    expect(arrow).toBeDisabled();
  }
  expect(screen.getByText('…')).toBeVisible();

  db.likesLoading = new Set();
  rerender(
    <MemoryRouter initialEntries={['/chat/rooms/bowel']}>
      <Routes>
        <Route path="/chat/rooms/:roomId" element={<RoomPage />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(
    screen.getByRole('button', {
      name: 'Upvoted Travelling with a bowel programme. Press to take it back.',
    }),
  ).toHaveAttribute('aria-pressed', 'true');
});

it('upvotes the same opening post from its room row, including the author’s own topic', async () => {
  db.liked = [];
  db.topics = [topic({ id: 'mine', title: 'My new post', authorId: 'me' })];
  renderRoom();
  await userEvent.click(screen.getByRole('button', { name: 'Upvote My new post' }));
  expect(db.liked).toEqual(['mine-post']);
});

it('checks the topic list alone on first subscribe and reloads stats, openers and likes only when something arrived', async () => {
  db.catchUp.mockClear();
  db.reloadStats.mockClear();
  db.reloadOpeners.mockClear();
  db.reloadLikes.mockClear();
  db.catchUpChanged = false;
  renderRoom();

  await act(async () => {
    db.realtime?.onFirstSubscribe?.({ joinedLive: false });
    await Promise.resolve();
  });
  expect(db.catchUp).toHaveBeenCalledTimes(1);
  expect(db.reloadStats).not.toHaveBeenCalled();
  expect(db.reloadOpeners).not.toHaveBeenCalled();
  expect(db.reloadLikes).not.toHaveBeenCalled();

  db.catchUpChanged = true;
  await act(async () => {
    db.realtime?.onFirstSubscribe?.({ joinedLive: false });
    await Promise.resolve();
  });
  expect(db.catchUp).toHaveBeenCalledTimes(2);
  expect(db.reloadStats).toHaveBeenCalledTimes(1);
  expect(db.reloadOpeners).toHaveBeenCalledTimes(1);
  expect(db.reloadLikes).toHaveBeenCalledTimes(1);
});
