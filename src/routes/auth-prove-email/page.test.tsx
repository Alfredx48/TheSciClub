import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  prove: vi.fn<(account: string, token: string) => Promise<string>>(),
  decline: vi.fn<(account: string, token: string) => Promise<string>>(),
}));

vi.mock('@/lib/email-proof', () => ({
  proveEmailByLink: (account: string, token: string) => state.prove(account, token),
  declineEmailProof: (account: string, token: string) => state.decline(account, token),
}));

const { default: AuthProveEmailPage } = await import('@/routes/auth-prove-email/page');

const ACCOUNT = '0f8fad5b-d9cb-469f-a165-70867728950e';
const TOKEN = 'ab'.repeat(32);

function open(query: string) {
  window.history.replaceState(null, '', `/auth/prove-email.html?${query}`);
  return render(<AuthProveEmailPage />);
}

beforeEach(() => {
  state.prove.mockReset().mockResolvedValue('proved');
  state.decline.mockReset().mockResolvedValue('declined');
});
afterEach(() => {
  window.history.replaceState(null, '', '/');
});

// The owner, 2026-12-08: "verify e-mail by clicking link in e-mail", with
// "This was not me" for somebody else's address.
describe("the link in a new member's confirming email", () => {
  it('confirms only on a tap, so a mail service opening it decides nothing', async () => {
    open(`account=${ACCOUNT}&token=${TOKEN}`);
    expect(screen.getByRole('heading', { name: 'Confirm your email' })).toBeInTheDocument();
    expect(state.prove).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm my email' }));
    expect(state.prove).toHaveBeenCalledWith(ACCOUNT, TOKEN);
    expect(
      await screen.findByRole('heading', { name: 'Your email is confirmed' }),
    ).toBeInTheDocument();
  });

  it('says when the link no longer works', async () => {
    state.prove.mockResolvedValue('gone');
    open(`account=${ACCOUNT}&token=${TOKEN}`);
    await userEvent.click(screen.getByRole('button', { name: 'Confirm my email' }));
    expect(
      await screen.findByRole('heading', { name: 'This link no longer works' }),
    ).toBeInTheDocument();
  });

  it('ends the link on This was not me, and says the team was told', async () => {
    open(`account=${ACCOUNT}&token=${TOKEN}&answer=not-me`);
    expect(screen.getByRole('heading', { name: 'Was this not you?' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'This was not me' }));
    expect(state.decline).toHaveBeenCalledWith(ACCOUNT, TOKEN);
    expect(state.prove).not.toHaveBeenCalled();
    expect(await screen.findByText(/team has been told/)).toBeInTheDocument();
  });

  it('lets a dropped connection be tried again', async () => {
    state.decline.mockResolvedValueOnce('failed');
    open(`account=${ACCOUNT}&token=${TOKEN}&answer=not-me`);
    await userEvent.click(screen.getByRole('button', { name: 'This was not me' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was changed');
    expect(screen.getByRole('button', { name: 'This was not me' })).toBeEnabled();
  });

  it('refuses a cut-off link', () => {
    open(`account=${ACCOUNT}&token=abc`);
    expect(screen.getByRole('heading', { name: 'This link is not complete' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
