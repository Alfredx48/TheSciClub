import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  address: null as string | null,
  send: vi.fn<() => Promise<string>>(),
  recheck: vi.fn(),
  announce: vi.fn(),
}));

vi.mock('@/lib/email-proof', () => ({
  useUnprovenEmail: () => state.address,
  sendEmailLink: () => state.send(),
  recheckUnprovenEmail: () => {
    state.recheck();
  },
}));
vi.mock('@/lib/announce', () => ({ useAnnounce: () => state.announce }));

const { ConfirmEmailBanner } = await import('@/routes/me/confirm-email-banner');

beforeEach(() => {
  sessionStorage.clear();
  state.address = 'sam@example.com';
  state.send.mockReset().mockResolvedValue('sent');
  state.recheck.mockReset();
  state.announce.mockReset();
});

// The owner, 2026-11-04: in now, confirm the email from Me. A link since
// 2026-12-08: "With e-mails let's use links".
describe('confirm your email', () => {
  it('offers a code as well as the link', async () => {
    render(<ConfirmEmailBanner />);
    expect(screen.getByRole('heading', { name: 'Confirm your email' })).toBeInTheDocument();
    expect(screen.getByText(/sam@example\.com is yours/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(state.announce).toHaveBeenCalledWith('We emailed a code and a link to sam@example.com.');
    expect(
      screen.getByText(
        /We emailed a code and a link to sam@example\.com\. Enter the six-digit code/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveAttribute('autocomplete', 'one-time-code');
  });

  it('asks again on coming back from the email', async () => {
    render(<ConfirmEmailBanner />);
    await userEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(state.recheck).toHaveBeenCalled();
  });

  it('says to wait before another', async () => {
    state.send.mockResolvedValueOnce('wait');
    render(<ConfirmEmailBanner />);
    await userEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    expect(screen.getByRole('button', { name: /Send again in/ })).toBeDisabled();
    expect(await screen.findByRole('alert')).toHaveTextContent('Wait a minute');
  });

  it('shows nothing with nothing to confirm', () => {
    state.address = null;
    const { container } = render(<ConfirmEmailBanner />);
    expect(container).toBeEmptyDOMElement();
  });
});
