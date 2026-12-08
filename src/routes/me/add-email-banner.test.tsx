import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as AccountEmail from '@/lib/account-email';
import type { SignInDetails, SignInState } from '@/lib/account-email';
import { AnnounceProvider } from '@/lib/announce';

const calls = vi.hoisted(() => ({ list: [] as string[], fail: null as string | null }));

vi.mock('@/lib/account-email', async (importOriginal) => ({
  ...(await importOriginal<typeof AccountEmail>()),
  changeEmail: (email: string) => {
    calls.list.push(`change:${email}`);
    return Promise.resolve(calls.fail ? { ok: false, error: calls.fail } : { ok: true });
  },
  resendEmailChange: (email: string) => {
    calls.list.push(`resend:${email}`);
    return Promise.resolve({ ok: true });
  },
  verifyEmailChangeCode: (email: string, code: string) => {
    calls.list.push(`verify:${email}:${code}`);
    return Promise.resolve(
      code === '123456' ? { ok: true } : { ok: false, error: 'That code did not work.' },
    );
  },
}));

const { AddEmail } = await import('@/routes/me/add-email-banner');

function details(overrides: Partial<SignInDetails> = {}): SignInState {
  return {
    status: 'ready',
    details: {
      email: null,
      pendingEmail: null,
      googleAddress: null,
      providers: { google: null, apple: null, email: false },
      ...overrides,
    },
  };
}

const reload = vi.fn();

function renderBanner(state: SignInState) {
  return render(
    <AnnounceProvider>
      <AddEmail state={state} reload={reload} />
    </AnnounceProvider>,
  );
}

beforeEach(() => {
  calls.list = [];
  calls.fail = null;
  reload.mockClear();
});

// In the Email card under Me -> Account, not a banner over Me (the owner,
// 2026-12-08: "no pop up like we have").
describe('adding an email', () => {
  // No password with it (the owner, 2026-12-07: "We should use codes for both
  // e-mail and phone, so no need for passwords").
  it('asks a phone account for an email, and no password', async () => {
    renderBanner(details());
    expect(screen.getByText(/This account has no email yet/)).toBeInTheDocument();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.queryByText(/no longer sends codes/)).toBeNull();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Add email' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Email'), 'Dana@Example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Add email' }));
    // The address is cleaned by the client function, not by the form.
    expect(calls.list).toEqual(['change:Dana@Example.com']);
    expect(reload).toHaveBeenCalled();
  });

  it('draws nothing for an account that has a confirmed email', () => {
    renderBanner(details({ email: 'dana@example.com' }));
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
  });

  it('draws nothing while the account is being read', () => {
    renderBanner({ status: 'loading' });
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
  });

  describe('Use my Google address', () => {
    it('is one tap that sets the address Google gave', async () => {
      renderBanner(details({ googleAddress: 'dana@gmail.com' }));
      await userEvent.click(
        screen.getByRole('button', { name: 'Use my Google address (dana@gmail.com)' }),
      );
      expect(calls.list).toEqual(['change:dana@gmail.com']);
      expect(reload).toHaveBeenCalled();
    });

    it('is not offered when Google is not linked', () => {
      renderBanner(details({ googleAddress: null }));
      expect(
        screen.queryByRole('button', { name: /Use my Google address/ }),
      ).not.toBeInTheDocument();
    });

    it('leaves the email form below it', () => {
      renderBanner(details({ googleAddress: 'dana@gmail.com' }));
      expect(screen.getByLabelText('Email')).toBeInTheDocument();
    });

    it('says why when the address was refused, and does not reload', async () => {
      calls.fail = 'That address is already in use.';
      renderBanner(details({ googleAddress: 'dana@gmail.com' }));
      await userEvent.click(
        screen.getByRole('button', { name: 'Use my Google address (dana@gmail.com)' }),
      );
      expect(await screen.findByRole('alert')).toHaveTextContent('already in use');
      expect(reload).not.toHaveBeenCalled();
    });
  });

  // Confirmed with a code (the owner, 2026-12-08: "When a user adds an e-mail
  // to an account, let's verify it with a code").
  it('says a code is coming when the address is sent', async () => {
    renderBanner(details());
    expect(screen.getByText('We email you a code to confirm it.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Email'), 'dana@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Add email' }));
    expect(calls.list).toEqual(['change:dana@example.com']);
    expect(reload).toHaveBeenCalled();
  });

  it('asks for the emailed code, and the full code confirms the address', async () => {
    renderBanner(details({ pendingEmail: 'dana@gmail.com' }));
    expect(screen.getByText(/We emailed a 6-digit code to dana@gmail.com/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Code'), '123456');
    expect(calls.list).toEqual(['verify:dana@gmail.com:123456']);
    expect(reload).toHaveBeenCalled();
  });

  it('says so when the code is wrong, and the address stays waiting', async () => {
    renderBanner(details({ pendingEmail: 'dana@gmail.com' }));
    await userEvent.type(screen.getByLabelText('Code'), '999999');
    expect(await screen.findByRole('alert')).toHaveTextContent('That code did not work.');
    expect(reload).not.toHaveBeenCalled();
  });

  it('sends a new code while the address waits', async () => {
    renderBanner(details({ pendingEmail: 'dana@gmail.com' }));
    await userEvent.click(screen.getByRole('button', { name: 'Send a new code' }));
    expect(calls.list).toEqual(['resend:dana@gmail.com']);
  });

  it('lets somebody who mistyped start again with a different address', async () => {
    renderBanner(details({ pendingEmail: 'dna@gmail.com' }));
    await userEvent.click(screen.getByRole('button', { name: 'Use a different address' }));
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
  });
});
