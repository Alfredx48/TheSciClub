import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmailProof } from '@/lib/email-proof';
import { rememberEmail } from '@/lib/email-wait';

const state = vi.hoisted(() => ({
  confirm: vi.fn(),
  now: vi.fn<() => Promise<EmailProof | null | 'failed'>>(),
  send: vi.fn<() => Promise<string>>(),
  change: vi.fn<(address: string) => Promise<string>>(),
}));

vi.mock('@/lib/email-proof', () => ({
  emailProofNow: () => state.now(),
  confirmEmailCode: state.confirm,
  sendEmailLink: () => state.send(),
  changeUnprovenEmail: (address: string) => state.change(address),
}));

const { ProveEmailStep, PROOF_POLL_MS } = await import('@/routes/onboarding/prove-email-step');

const WAITING: EmailProof = { address: 'sam@example.com', declined: false };

beforeEach(() => {
  rememberEmail('proof', WAITING.address);
  state.now.mockReset().mockResolvedValue(WAITING);
  state.send.mockReset().mockResolvedValue('sent');
  state.change.mockReset().mockResolvedValue('sent');
});
afterEach(() => {
  vi.useRealTimers();
});

// The owner, 2026-12-08: "instead of the last screen being a code, have it be
// a blocking message in the app, verify e-mail by clicking link in e-mail.
// With a resend e-mail button or change e-mail button".
describe("joining's last screen: confirm your email by its link", () => {
  it('offers a code and Resend email after a minute', () => {
    render(<ProveEmailStep initial={WAITING} onProved={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Confirm your email' })).toBeInTheDocument();
    expect(screen.getByText(/We emailed a code and a link to/)).toHaveTextContent(
      'We emailed a code and a link to sam@example.com.',
    );
    expect(screen.getByRole('textbox')).toHaveAttribute('autocomplete', 'one-time-code');
    expect(screen.getByRole('button', { name: /^Send again in \d:\d\d$/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Change email' })).toBeInTheDocument();
  });

  it('keeps a leading zero when pasting and advances only after proof', async () => {
    const user = userEvent.setup();
    const onProved = vi.fn();
    state.confirm.mockResolvedValueOnce('refused').mockResolvedValueOnce('proved');
    render(<ProveEmailStep initial={WAITING} onProved={onProved} />);
    await navigator.clipboard.writeText('012345');
    await user.click(screen.getByRole('button', { name: 'Paste code' }));
    await user.click(screen.getByRole('button', { name: 'Verify code' }));
    expect(state.confirm).toHaveBeenCalledWith('012345');
    expect(onProved).not.toHaveBeenCalled();
    await user.type(screen.getByRole('textbox'), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify code' }));
    expect(onProved).toHaveBeenCalledTimes(1);
  });

  it('goes on by itself once the link is tapped, on any device', async () => {
    vi.useFakeTimers();
    const onProved = vi.fn();
    render(<ProveEmailStep initial={WAITING} onProved={onProved} />);
    state.now.mockResolvedValue(null);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROOF_POLL_MS);
    });
    expect(onProved).toHaveBeenCalledTimes(1);
  });

  it('sends the link again once the wait is over', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<ProveEmailStep initial={WAITING} onProved={vi.fn()} />);
    // A second at a time: each tick is set after the last one renders.
    for (let second = 0; second < 61; second += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
    }
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(screen.getByRole('button', { name: 'Resend email' }));
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('status')).toHaveTextContent('Sent again.');
  });

  it('changes the address and sends the link there', async () => {
    render(<ProveEmailStep initial={WAITING} onProved={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Change email' }));
    await userEvent.type(screen.getByLabelText('Your email'), 'Sam.New@Example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    expect(state.change).toHaveBeenCalledWith('Sam.New@Example.com');
    expect(await screen.findByText(/We emailed a code and a link to/)).toHaveTextContent(
      'We emailed a code and a link to sam.new@example.com.',
    );
  });

  it('says why a new address was refused', async () => {
    state.change.mockResolvedValue('taken');
    render(<ProveEmailStep initial={WAITING} onProved={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Change email' }));
    await userEvent.type(screen.getByLabelText('Your email'), 'pat@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Another account already has that address.',
    );
  });

  it('after This was not me, says so and asks for another address', () => {
    render(
      <ProveEmailStep
        initial={{ address: 'sam@example.com', declined: true }}
        onProved={vi.fn()}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Whoever reads sam@example.com said this was not them. Check it for a typo, and type your own email.',
    );
    expect(screen.getByLabelText('Your email')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Resend email/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Keep/ })).toBeNull();
  });

  it('tells the joiner as soon as the owner says no', async () => {
    vi.useFakeTimers();
    render(<ProveEmailStep initial={WAITING} onProved={vi.fn()} />);
    state.now.mockResolvedValue({ address: 'sam@example.com', declined: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROOF_POLL_MS);
    });
    expect(screen.getByRole('alert')).toHaveTextContent('said this was not them');
    expect(screen.getByLabelText('Your email')).toBeInTheDocument();
  });
});
