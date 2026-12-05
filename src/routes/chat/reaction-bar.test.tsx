import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ReactionsState } from '@/lib/chat/reactions';
import { excerpt, HOLD_MS, ReactionBar } from '@/routes/chat/reaction-bar';

vi.mock('emoji-picker-element', () => ({
  Picker: function Picker() {
    const element = document.createElement('div');
    element.dataset.testid = 'fake-picker';
    return element;
  },
}));
vi.mock('@/lib/chat/authors', () => ({
  useChatAuthors: () =>
    new Map([
      ['other', { displayName: 'Sam' }],
      ['me', { displayName: 'Alex' }],
    ]),
}));
const state = (extra: Partial<ReactionsState> = {}): ReactionsState => ({
  rows: [],
  loading: false,
  pending: new Set(),
  error: null,
  failure: null,
  choose: vi.fn(() => Promise.resolve(true)),
  reload: vi.fn(),
  ...extra,
});
describe('reaction controls', () => {
  // Phones saw React greyed out for over 30 s under load (2026-11-03).
  it('keeps React usable while counts are still loading', () => {
    render(
      <ReactionBar target="m1" what="the message" readerId="me" state={state({ loading: true })} />,
    );
    expect(screen.getByRole('button', { name: 'React to “the message”' })).toBeEnabled();
  });
  it('opens React at once, but waits for the reader’s own reaction before a choice', async () => {
    const data = state({ loading: true, unread: new Set(['m1']) });
    const { rerender } = render(
      <ReactionBar target="m1" what="the message" readerId="me" state={data} />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'React to “the message”' }));
    const picker = screen.getByRole('dialog', { name: 'React to “the message”' });
    expect(within(picker).getByRole('status')).toHaveTextContent('Loading your reaction…');
    expect(within(picker).getByRole('button', { name: 'Love' })).toBeDisabled();
    // Read: the reader had Love, so a tap now takes it back.
    rerender(
      <ReactionBar
        target="m1"
        what="the message"
        readerId="me"
        state={{
          ...data,
          loading: false,
          unread: new Set(),
          rows: [{ target_id: 'm1', member_id: 'me', emoji: '❤️' }],
        }}
      />,
    );
    await user.click(within(picker).getByRole('button', { name: 'Love' }));
    expect(data.choose).toHaveBeenCalledWith('m1', null);
  });
  it('shows React and Reply directly while keeping Edit in the menu', async () => {
    const data = state({ rows: [{ target_id: 'm1', member_id: 'other', emoji: '❤️' }] });
    render(
      <ReactionBar
        compact
        target="m1"
        what="the message"
        readerId="me"
        state={data}
        reply={<button type="button">Reply</button>}
        actions={<button type="button">Edit</button>}
      />,
    );
    expect(screen.getByRole('button', { name: /Love: 1 reaction/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'React to “the message”' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reply' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'React to “the message”' }));
    const picker = screen.getByRole('dialog', { name: 'React to “the message”' });
    await user.click(within(picker).getByRole('button', { name: 'Love' }));
    expect(data.choose).toHaveBeenCalledWith('m1', '❤️');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the picker open after a failed save so the choice can be retried', async () => {
    const data = state({
      choose: vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
    });
    render(<ReactionBar compact target="m1" what="the message" readerId="me" state={data} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'React to “the message”' }));
    await user.click(screen.getByRole('button', { name: 'Love' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Love' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(data.choose).toHaveBeenCalledTimes(2);
  });
  it('marks your choice in the picker and lets you remove it directly', async () => {
    const data = state({ rows: [{ target_id: 'm1', member_id: 'me', emoji: '❤️' }] });
    render(<ReactionBar compact target="m1" what="the message" readerId="me" state={data} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'React to “the message”' }));
    const choice = within(screen.getByRole('dialog')).getByRole('button', { name: 'Love' });
    expect(choice).toHaveAttribute('aria-pressed', 'true');
    await user.click(choice);
    expect(data.choose).toHaveBeenCalledWith('m1', null);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('performs an existing action and closes the menu', async () => {
    const edit = vi.fn();
    render(
      <ReactionBar
        compact
        target="m1"
        what="the message"
        readerId="me"
        state={state()}
        actions={
          <button type="button" onClick={edit}>
            Edit
          </button>
        }
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Actions for the message' }));
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    expect(edit).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('replies directly without opening the actions menu', async () => {
    const onReply = vi.fn();
    render(
      <ReactionBar
        compact
        target="m1"
        what="the message"
        readerId="me"
        state={state()}
        reply={
          <button type="button" onClick={onReply}>
            Reply
          </button>
        }
      />,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reply' }));
    expect(onReply).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('restores keyboard focus to the actions button after closing the menu', async () => {
    render(
      <ReactionBar
        compact
        target="m1"
        what="the message"
        readerId="me"
        state={state()}
        actions={<button type="button">Edit</button>}
      />,
    );
    const user = userEvent.setup();
    const opener = screen.getByRole('button', { name: 'Actions for the message' });
    await user.click(opener);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });
  it('opens a keyboard accessible picker, shows names and saves a choice', async () => {
    const data = state({ rows: [{ target_id: 'p1', member_id: 'other', emoji: '❤️' }] });
    render(<ReactionBar target="p1" what="the question" readerId="me" state={data} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'React to “the question”' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Sam/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Celebrate' }));
    expect(data.choose).toHaveBeenCalledWith('p1', '🎉');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  // The owner, 2026-11-14: a + opens every emoji, as WhatsApp's does.
  it('reacts with any emoji picked after +, and never with words', async () => {
    const data = state({ rows: [{ target_id: 'm1', member_id: 'other', emoji: '😍' }] });
    render(<ReactionBar target="m1" what="the message" readerId="me" state={data} />);
    expect(screen.getByRole('button', { name: /😍: 1 reaction/ })).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'React to “the message”' }));
    await user.click(screen.getByRole('button', { name: 'Every emoji' }));
    const grid = await screen.findByTestId('fake-picker');
    const click = (unicode: string) =>
      grid.dispatchEvent(new CustomEvent('emoji-click', { detail: { unicode } }));
    click('hi');
    expect(data.choose).not.toHaveBeenCalled();
    click('👨‍👩‍👧');
    expect(data.choose).toHaveBeenCalledWith('m1', '👨‍👩‍👧');
  });
  // The owner, 2026-11-17: a tap on your own shows who reacted, and takes it
  // back only from there.
  it('shows who reacted from your own count chip, and removes it from there', async () => {
    const data = state({ rows: [{ target_id: 'm1', member_id: 'me', emoji: '👍' }] });
    render(<ReactionBar target="m1" what="the message" readerId="me" state={data} />);
    const chip = screen.getByRole('button', { name: /Thumbs up: 1 reaction/ });
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    const user = userEvent.setup();
    await user.click(chip);
    expect(data.choose).not.toHaveBeenCalled();
    const sheet = screen.getByRole('dialog', { name: 'Who reacted to “the message”' });
    await user.click(within(sheet).getByRole('button', { name: /Tap to remove/ }));
    expect(data.choose).toHaveBeenCalledWith('m1', null);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('keeps the picker open if saving fails and closes with Escape', async () => {
    const data = state({ choose: vi.fn(() => Promise.resolve(false)) });
    render(<ReactionBar target="p1" what="the reply" readerId="me" state={data} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'React to “the reply”' }));
    await user.click(screen.getByRole('button', { name: 'Love' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'React to “the reply”' })).toHaveFocus();
  });
  it('does not show stale counts after a read failure', () => {
    const data = state({
      rows: [{ target_id: 'p1', member_id: 'me', emoji: '👍' }],
      error: 'Offline',
    });
    render(<ReactionBar target="p1" what="the reply" readerId="me" state={data} />);
    expect(screen.queryByRole('button', { name: /Thumbs up/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry reactions' })).toBeInTheDocument();
  });

  // The owner, 2026-10-10: the picker is the emoji, not the message again.
  it('quotes only the start of a long message, in plain words, with no Done button', async () => {
    const long =
      'Has anybody flown with a power chair recently? The airline says it is fine, but I have heard otherwise from two people.';
    const data = state();
    render(<ReactionBar target="m1" what={long} readerId="me" state={data} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /^React to “Has anybody flown/ }));
    const dialog = screen.getByRole('dialog');
    const quote = within(dialog).getByText(/^“Has anybody flown/);
    expect(quote.textContent).toBe(`“${excerpt(long)}”`);
    expect(quote.tagName).not.toBe('H2');
    expect(quote.className).not.toMatch(/font-bold/);
    expect(within(dialog).queryByRole('button', { name: 'Done' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    // A choice closes it.
    await user.click(within(dialog).getByRole('button', { name: 'Love' }));
    expect(data.choose).toHaveBeenCalledWith('m1', '❤️');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not put a description such as "this photograph" in quotes', () => {
    render(
      <ReactionBar
        target="m1"
        what="this photograph"
        quoted={false}
        readerId="me"
        state={state()}
      />,
    );
    expect(screen.getByRole('button', { name: 'React to this photograph' })).toBeInTheDocument();
  });
});

// The owner, 2026-10-11: anybody can see who reacted by holding a reaction.
describe('holding a reaction shows who reacted', () => {
  const rows = [
    { target_id: 'm1', member_id: 'other', emoji: '❤️' as const },
    { target_id: 'm1', member_id: 'me', emoji: '👍' as const },
  ];
  function hold(chip: HTMLElement, ms = HOLD_MS) {
    fireEvent.pointerDown(chip, { button: 0, clientX: 10, clientY: 10 });
    act(() => {
      vi.advanceTimersByTime(ms);
    });
    fireEvent.pointerUp(chip);
    fireEvent.click(chip);
  }

  it('opens the names with the held emoji first, and does not react', () => {
    vi.useFakeTimers();
    try {
      const data = state({ rows });
      render(<ReactionBar target="m1" what="the message" readerId="me" state={data} />);
      hold(screen.getByRole('button', { name: /Love: 1 reaction/ }));
      const sheet = screen.getByRole('dialog', { name: 'Who reacted to “the message”' });
      expect(within(sheet).getByRole('heading')).toHaveTextContent('2 Reactions');
      // Yours first, then the held emoji's; yours is a tap to take back.
      const people = within(within(sheet).getByRole('list')).getAllByRole('listitem');
      expect(people.map((row) => row.textContent)).toEqual([
        'AYouTap to remove👍',
        'SSamreacted ❤️❤️',
      ]);
      expect(data.choose).not.toHaveBeenCalled();
      fireEvent.click(within(sheet).getByRole('button', { name: /Tap to remove/ }));
      expect(data.choose).toHaveBeenCalledWith('m1', null);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a short tap still reacts and shows no names', () => {
    vi.useFakeTimers();
    try {
      const data = state({ rows });
      render(<ReactionBar target="m1" what="the message" readerId="me" state={data} />);
      hold(screen.getByRole('button', { name: /Love: 1 reaction/ }), HOLD_MS - 100);
      expect(data.choose).toHaveBeenCalledWith('m1', '❤️');
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a finger that moves is scrolling, not holding', () => {
    vi.useFakeTimers();
    try {
      render(<ReactionBar target="m1" what="the message" readerId="me" state={state({ rows })} />);
      const chip = screen.getByRole('button', { name: /Love: 1 reaction/ });
      fireEvent.pointerDown(chip, { button: 0, clientX: 10, clientY: 10 });
      fireEvent.pointerMove(chip, { clientX: 10, clientY: 40 });
      act(() => {
        vi.advanceTimersByTime(HOLD_MS * 2);
      });
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('right-click or the menu key opens the names too', () => {
    const data = state({ rows });
    render(<ReactionBar target="m1" what="the message" readerId="me" state={data} />);
    fireEvent.contextMenu(screen.getByRole('button', { name: /Thumbs up: 1 reaction/ }));
    expect(
      screen.getByRole('dialog', { name: 'Who reacted to “the message”' }),
    ).toBeInTheDocument();
    expect(data.choose).not.toHaveBeenCalled();
  });

  it('shows the names even to somebody who cannot react, whose tap does nothing', async () => {
    const data = state({ rows });
    render(<ReactionBar target="m1" what="the message" readerId={null} state={data} />);
    const chip = screen.getByRole('button', { name: /Love: 1 reaction/ });
    expect(chip).toHaveAttribute('aria-disabled', 'true');
    await userEvent.setup().click(chip);
    expect(data.choose).not.toHaveBeenCalled();
    fireEvent.contextMenu(chip);
    expect(screen.getByRole('dialog', { name: /Who reacted/ })).toHaveTextContent('Sam');
  });

  // The owner, 2026-11-14: with a mouse, a click shows who reacted, as WhatsApp's does.
  it('with a mouse, a click on a count shows who reacted and does not react', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('pointer: fine') }));
    try {
      const data = state({ rows });
      render(<ReactionBar target="m1" what="the message" readerId="me" state={data} />);
      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: /Love: 1 reaction.*Show who reacted/ }));
      expect(screen.getByRole('dialog', { name: /Who reacted/ })).toHaveTextContent('Sam');
      expect(data.choose).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('closes with its Close button', async () => {
    render(<ReactionBar target="m1" what="the message" readerId="me" state={state({ rows })} />);
    fireEvent.contextMenu(screen.getByRole('button', { name: /Love: 1 reaction/ }));
    const sheet = screen.getByRole('dialog', { name: /Who reacted/ });
    await userEvent.setup().click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('excerpt', () => {
  it('keeps a short text whole, on one line', () => {
    expect(excerpt('Rugby\non Tuesdays')).toBe('Rugby on Tuesdays');
  });

  it('cuts at a word within 80 characters, with an ellipsis', () => {
    const cut = excerpt('word '.repeat(40));
    expect(Array.from(cut).length).toBeLessThanOrEqual(81);
    expect(cut.endsWith('word…')).toBe(true);
  });

  it('never cuts an emoji in half', () => {
    const cut = excerpt('🙂'.repeat(100));
    expect(cut).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});
