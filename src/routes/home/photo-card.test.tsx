import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Attachments from '@/lib/chat/attachments';
import type { ChatAuthor } from '@/lib/chat/types';
import { PhotoCard } from '@/routes/home/photo-card';
import { makeHomeTopic, makePost } from '@/test/factory';

// Signing is a storage call under the reader's token; stubbed, as the grid's
// own test does.
const urls = vi.hoisted(() => new Map<string, string>());
vi.mock('@/lib/chat/attachments', async (importOriginal) => ({
  ...(await importOriginal<typeof Attachments>()),
  useAttachmentUrls: (paths: readonly string[]) =>
    new Map([...urls].filter(([path]) => paths.includes(path))),
  // No small copies here: tiles and viewer draw the same URL.
  useSmallCopies: (paths: readonly string[]) => {
    const found = new Map([...urls].filter(([path]) => paths.includes(path)));
    return { small: found, full: found };
  },
}));

beforeEach(() => {
  urls.clear();
  urls.set('rooms/equip/a.webp', 'https://signed/a');
  urls.set('rooms/equip/b.webp', 'https://signed/b');
});

const jan: ChatAuthor = {
  id: 'jan',
  displayName: 'Jan',
  username: null,
  photoPath: null,
  photoAlt: null,
  avatarColor: null,
  level: 'T10',
  isAdmin: false,
  hasProfile: true,
};

const photoTopic = (o: Parameters<typeof makeHomeTopic>[0] = {}) =>
  makeHomeTopic({
    id: 't1',
    roomId: 'equip',
    title: 'First trip out with the new cushion',
    photo: true,
    opening: makePost({
      body: 'Four hours sitting and no marks. https://example.org/cushion',
      attachments: ['rooms/equip/a.webp', 'rooms/equip/b.webp'],
    }),
    ...o,
  });

function Destination() {
  const location = useLocation();
  return (
    <p data-testid="destination">
      {location.pathname} {JSON.stringify(location.state)}
    </p>
  );
}

function renderCard(props: Partial<Parameters<typeof PhotoCard>[0]> = {}) {
  return render(
    <MemoryRouter initialEntries={['/home']}>
      <PhotoCard topic={photoTopic()} author={jan} linkState={{ from: 'home' }} {...props} />
      <Destination />
    </MemoryRouter>,
  );
}

describe('a photograph on Home', () => {
  it('draws the photographs with Chat’s own grid', () => {
    renderCard();
    expect(
      screen.getByRole('button', { name: 'Photograph 1 of 2 from Jan. Open the topic.' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Photograph 2 of 2 from Jan. Open the topic.' }),
    ).toBeInTheDocument();
  });

  // Chat's default sizes one photograph for a bubble, which left half the
  // card empty. The card asks the grid to fill it.
  it('opens the topic from a photograph and preserves the way back to Home', async () => {
    renderCard();
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Photograph 1 of 2 from Jan. Open the topic.' }));
    expect(screen.getByTestId('destination')).toHaveTextContent(
      '/chat/rooms/equip/topics/t1 {"from":"home"}',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens the room from its label rather than the topic', async () => {
    renderCard();
    const roomLink = screen.getByRole('link', { name: 'Bowel management' });
    await userEvent.setup().click(roomLink);
    expect(screen.getByTestId('destination')).toHaveTextContent(
      '/chat/rooms/bowel {"from":"home"}',
    );
  });

  it('draws a single photograph the full width of the card', () => {
    renderCard({
      topic: photoTopic({ opening: makePost({ attachments: ['rooms/equip/a.webp'] }) }),
    });
    const tile = screen.getByRole('button', {
      name: 'Photograph 1 of 1 from Jan. Open the topic.',
    });
    expect(tile.className).toContain('w-full');
    expect(tile.className).not.toContain('aspect-');
  });

  it('draws no likes until it is handed them', () => {
    renderCard();
    expect(screen.queryByRole('button', { name: /^Upvote/ })).toBeNull();
  });

  it('likes the opening post, named for the topic', async () => {
    const onToggle = vi.fn();
    renderCard({
      likes: {
        likedBy: ['jan'],
        readerId: 'me',
        score: 1,
        myVote: 0,
        boost: null,
        onToggle,
        onDownvote: vi.fn(),
        failure: null,
      },
    });
    expect(
      screen.getByRole('button', {
        name: 'Score 1 on First trip out with the new cushion. Show who upvoted.',
      }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Upvote First trip out with the new cushion' }),
    );
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it('draws Like and the count on the reader’s own photograph', () => {
    renderCard({
      likes: {
        likedBy: ['jan'],
        readerId: 'me',
        score: 1,
        myVote: 0,
        boost: null,
        onToggle: vi.fn(),
        onDownvote: vi.fn(),
        failure: null,
      },
    });
    expect(screen.getByRole('button', { name: /^Upvote/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /^Score 1 on/ })).toBeInTheDocument();
  });

  it('says so when a like did not land', () => {
    renderCard({
      likes: {
        likedBy: [],
        readerId: 'me',
        score: 0,
        myVote: 0,
        boost: null,
        onToggle: vi.fn(),
        onDownvote: vi.fn(),
        failure: 'Your like was not saved. You cannot like this.',
      },
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Your like was not saved.');
  });

  it('draws no likes when the opening post was taken back', () => {
    renderCard({
      topic: photoTopic({ opening: null }),
      likes: {
        likedBy: ['jan'],
        readerId: 'me',
        score: 1,
        myVote: 0,
        boost: null,
        onToggle: vi.fn(),
        onDownvote: vi.fn(),
        failure: null,
      },
    });
    expect(screen.queryByRole('button', { name: /like/i })).toBeNull();
  });

  // It holds buttons, so it cannot be one link.
  it('puts no button inside a link', () => {
    renderCard();
    for (const button of screen.getAllByRole('button')) expect(button.closest('a')).toBeNull();
  });

  it('links the name to the profile, the title and Reply to the topic', () => {
    renderCard({ topic: photoTopic({ replyCount: 2 }) });
    expect(screen.getByRole('link', { name: 'Jan' })).toHaveAttribute('href', '/peers/jan');
    const topic = '/chat/rooms/equip/topics/t1';
    expect(
      screen.getByRole('link', { name: 'First trip out with the new cushion' }),
    ).toHaveAttribute('href', topic);
    expect(
      screen.getByRole('link', { name: 'Reply to First trip out with the new cushion' }),
    ).toHaveAttribute('href', topic);
    expect(
      screen.getByRole('link', { name: '2 replies to First trip out with the new cushion' }),
    ).toHaveAttribute('href', topic);
  });

  it('draws no count when nobody has replied, and still offers Reply', () => {
    renderCard({ topic: photoTopic({ replyCount: 0 }) });
    expect(screen.queryByRole('link', { name: /repl(y|ies) to/i })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\b0 repl/);
  });

  it('makes the web address in the words a link', () => {
    renderCard();
    expect(screen.getByRole('link', { name: 'example.org/cushion' })).toHaveAttribute(
      'href',
      'https://example.org/cushion',
    );
  });

  it('names somebody without a profile and does not link them', () => {
    renderCard({ author: { ...jan, hasProfile: false } });
    expect(screen.getByText('Jan')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Jan' })).toBeNull();
  });

  it('says Deleted member for somebody who has left', () => {
    renderCard({ topic: photoTopic({ authorId: null }), author: null });
    expect(screen.getByText('Deleted member')).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'Photograph 1 of 2 from Deleted member. Open the topic.',
      }),
    ).toBeInTheDocument();
  });

  it('does not say where the poster lives', () => {
    renderCard();
    expect(document.body.textContent).toContain('T10');
    expect(document.body.textContent).not.toMatch(/San Jose|Oakland/);
  });
});

it('shows zero views on a new post and the real count after it has been read', () => {
  renderCard({ viewCount: 0 });
  expect(screen.getByText('0 views')).toBeVisible();
});
it('shows a positive view count', () => {
  renderCard({ viewCount: 3 });
  expect(screen.getByText('3 views')).toBeVisible();
});
