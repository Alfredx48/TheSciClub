import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted((): { list: string[]; answer: string } => ({
  list: [],
  answer: 'declined',
}));

vi.mock('@/lib/account-email', () => ({
  declineEmailChange: (hash: string) => {
    calls.list.push(hash);
    return Promise.resolve(calls.answer);
  },
}));

const { default: AuthNotMePage } = await import('@/routes/auth-not-me/page');

const HASH = 'ab'.repeat(28);

function at(search: string) {
  window.history.replaceState(null, '', `/auth/not-me.html${search}`);
  render(<AuthNotMePage />);
}

afterEach(() => {
  calls.list = [];
  calls.answer = 'declined';
});

// The owner, 2026-12-08: "The email should have a button, "tap to confirm" or
// "This was not me", we need an option in case somebody is trying to use
// someone elses e-mail".
describe('This was not me', () => {
  it('cancels nothing until it is tapped, since mail services open links to check them', () => {
    at(`?token_hash=${HASH}`);
    expect(screen.getByRole('heading', { name: 'Was this not you?' })).toBeInTheDocument();
    expect(calls.list).toEqual([]);
  });

  it('cancels the waiting address when tapped', async () => {
    at(`?token_hash=${HASH}`);
    await userEvent.click(screen.getByRole('button', { name: 'This was not me' }));
    expect(calls.list).toEqual([HASH]);
    expect(
      await screen.findByRole('heading', { name: 'The address was not added' }),
    ).toBeInTheDocument();
  });

  it('says so when nothing is waiting any more', async () => {
    calls.answer = 'nothing';
    at(`?token_hash=${HASH}`);
    await userEvent.click(screen.getByRole('button', { name: 'This was not me' }));
    expect(await screen.findByRole('heading', { name: 'Nothing is waiting' })).toBeInTheDocument();
  });

  it('lets it be tried again when the connection drops', async () => {
    calls.answer = 'failed';
    at(`?token_hash=${HASH}`);
    await userEvent.click(screen.getByRole('button', { name: 'This was not me' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was changed');
    expect(screen.getByRole('button', { name: 'This was not me' })).toBeEnabled();
  });

  it('says the link is not complete without its hash', () => {
    at('');
    expect(screen.getByRole('heading', { name: 'This link is not complete' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
