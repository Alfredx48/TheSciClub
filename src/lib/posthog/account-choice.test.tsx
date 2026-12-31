import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { accountChoice, retryChoice, saveChoice } from './account-choice';
import { notifyTrialAuth } from './auth-bridge';
import { MemberChoice, SignupChoice } from './choice-ui';
import { getTrialConsent, setReplayConsent } from './consent';
import { fetchTrialIdentityResult, setTrialBaseOverride } from './transport';

vi.hoisted(() => {
  vi.stubEnv('VITE_POSTHOG_TRIAL', '1');
  vi.stubEnv('VITE_LIVE_ANALYTICS', '0');
});

const member = { userId: 'first', accessToken: 'fake' };
const send = vi.fn<typeof fetch>();
let choice = 'unset';
let revision = 0;
beforeEach(() => {
  choice = 'unset';
  revision = 0;
  send.mockReset().mockImplementation((url, init) => {
    expect(url).toBe('/analytics/consent');
    expect(init).toMatchObject({
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
      choice?: string;
      revision?: number;
    };
    if (body.choice) {
      if (body.revision !== revision) return Promise.resolve(new Response(null, { status: 409 }));
      choice = body.choice;
      revision++;
    }
    return Promise.resolve(Response.json({ choice, revision }));
  });
  vi.stubGlobal('fetch', send);
  setTrialBaseOverride('');
});
afterEach(() => {
  cleanup();
  notifyTrialAuth(null);
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('asks only once, saves unchecked as no, and refuses a stale grant from another device', async () => {
  const submit = createRef<() => void>();
  const ui = render(
    <>
      <MemberChoice pathname="/join" />
      <SignupChoice submit={submit} />
    </>,
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(send).not.toHaveBeenCalled();
  act(() => {
    notifyTrialAuth(member);
  });
  const box = await screen.findByRole('checkbox');
  expect(box).not.toBeChecked();
  expect(getTrialConsent().analyticsAllowed).toBe(false);
  act(() => {
    submit.current?.();
  });
  await waitFor(() => {
    expect(accountChoice().choice).toBe('declined');
  });
  ui.rerender(<MemberChoice pathname="/home" />);
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => {
    notifyTrialAuth(null);
  });
  choice = 'unset';
  revision = 0;
  act(() => {
    notifyTrialAuth({ ...member, userId: 'other' });
  });
  const allow = await screen.findByRole('button', { name: 'Allow analytics' });
  choice = 'declined';
  revision++;
  fireEvent.click(allow);
  await waitFor(() => {
    expect(accountChoice().choice).toBe('declined');
  });
  expect(getTrialConsent().analyticsAllowed).toBe(false);
  expect(choice).toBe('declined');
});

it('applies a saved grant on a second device and stops replay on remote withdrawal', async () => {
  choice = 'granted';
  revision = 1;
  notifyTrialAuth(member);
  render(<MemberChoice pathname="/home" />);
  await waitFor(() => {
    expect(getTrialConsent().analyticsAllowed).toBe(true);
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => {
    setReplayConsent(true, member.userId);
  });
  expect(getTrialConsent().replayAllowed).toBe(true);
  // A revoke and a later opt-in elsewhere must not restart a recording here.
  revision += 2;
  act(() => {
    retryChoice();
  });
  await waitFor(() => {
    expect(accountChoice().revision).toBe(3);
  });
  expect(getTrialConsent().replayAllowed).toBe(false);
  expect(getTrialConsent().analyticsAllowed).toBe(true);
  act(() => {
    setReplayConsent(true, member.userId);
  });
  choice = 'declined';
  revision++;
  send.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await act(async () => {
    await fetchTrialIdentityResult('', member.accessToken);
  });
  await waitFor(() => {
    expect(accountChoice().choice).toBe('declined');
  });
  expect(getTrialConsent().replayAllowed).toBe(false);
  choice = 'granted';
  revision++;
  act(() => {
    retryChoice();
  });
  await waitFor(() => {
    expect(getTrialConsent().analyticsAllowed).toBe(true);
  });
  expect(getTrialConsent().replayAllowed).toBe(false);
});

it('keeps a pending refusal across connection failures and retries against a newer revision', async () => {
  notifyTrialAuth(member);
  render(<MemberChoice pathname="/events" />);
  const no = await screen.findByRole('button', { name: 'No thanks' });
  send.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(no);
  await waitFor(() => {
    expect(accountChoice().status).toBe('error');
  });
  choice = 'granted';
  revision++;
  act(() => {
    window.dispatchEvent(new Event('online'));
  });
  await waitFor(() => {
    expect(accountChoice().choice).toBe('declined');
  });
  expect(choice).toBe('declined');
  expect(getTrialConsent().analyticsAllowed).toBe(false);
});

it('retries a failed withdrawal using the saved revision without an online event', async () => {
  choice = 'granted';
  revision = 1;
  notifyTrialAuth(member);
  render(<MemberChoice pathname="/home" />);
  await waitFor(() => {
    expect(getTrialConsent().analyticsAllowed).toBe(true);
  });
  send.mockResolvedValueOnce(new Response(null, { status: 503 }));
  act(() => {
    saveChoice('declined', accountChoice());
  });
  expect(getTrialConsent().analyticsAllowed).toBe(false);
  await waitFor(
    () => {
      expect(choice).toBe('declined');
      expect(accountChoice().choice).toBe('declined');
    },
    { timeout: 4000 },
  );
  expect(revision).toBe(2);
});
