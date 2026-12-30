import { renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const trial = vi.hoisted(() => ({
  trackAction: vi.fn(),
  collecting: true,
  session: null as object | null,
}));
vi.mock('@/lib/posthog', () => ({
  trackAction: trial.trackAction,
  useTrialCollecting: () => trial.collecting,
}));
vi.mock('@/lib/posthog/auth-bridge', () => ({ getTrialAuthSession: () => trial.session }));

import { useCountSignIn, useCountWelcome } from '@/routes/onboarding/count-sign-in';
import type { Step } from '@/routes/onboarding/types';

beforeEach(() => {
  trial.trackAction.mockClear();
  trial.collecting = true;
  trial.session = null;
});

it('counts each door and each try once, and leaves the sign-in itself to the session', () => {
  const { result, rerender } = renderHook(
    ({ step, out }: { step: Step; out: boolean }) => useCountSignIn(step, out),
    { initialProps: { step: 'signin', out: true } },
  );
  result.current.started('login'); // the code asked for
  result.current.started('login'); // and typed
  result.current.failed();
  result.current.failed();
  result.current.started('login');
  rerender({ step: 'join', out: true });
  rerender({ step: 'signin', out: true });
  rerender({ step: 'join', out: true });
  result.current.started('join');
  result.current.failed(); // joining has no failure to count
  rerender({ step: 'name', out: false });
  rerender({ step: 'join', out: true });
  result.current.started('join'); // a second account
  expect(trial.trackAction.mock.calls.flat()).toEqual([
    'login_opened',
    'login_started',
    'login_failed',
    'login_started',
    'signup_opened',
    'join_started',
    'join_started',
  ]);
});

it('counts the door still open when counting starts, and nothing from before', () => {
  trial.collecting = false;
  const { result, rerender } = renderHook(
    ({ step }: { step: Step }) => useCountSignIn(step, true),
    {
      initialProps: { step: 'join' },
    },
  );
  result.current.started('join');
  rerender({ step: 'signin' });
  result.current.started('login');
  result.current.failed();
  expect(trial.trackAction).not.toHaveBeenCalled();

  trial.collecting = true;
  rerender({ step: 'signin' });
  rerender({ step: 'signin' });
  result.current.started('login');
  expect(trial.trackAction.mock.calls.flat()).toEqual(['login_opened', 'login_started']);
});

it('starts afresh after a no and another yes, without the old try', () => {
  const { result, rerender } = renderHook(() => useCountSignIn('signin', true));
  result.current.started('login');
  trial.collecting = false;
  rerender();
  trial.collecting = true;
  trial.trackAction.mockClear();
  rerender();
  result.current.failed(); // the try from before the no
  result.current.started('login');
  expect(trial.trackAction.mock.calls.flat()).toEqual(['login_opened', 'login_started']);
});

it('never counts the door for a member whose own yes starts with their session', () => {
  trial.collecting = false; // signed out, they were not asked or said no
  const { rerender } = renderHook(() => useCountSignIn('signin', true));
  trial.session = {}; // the member row, and so the screen, comes later
  trial.collecting = true;
  rerender();
  expect(trial.trackAction).not.toHaveBeenCalled();
});

it('counts the first welcome question at a late yes, but not once it is answered', () => {
  trial.collecting = false;
  const seen = renderHook(
    ({ first }) => {
      useCountWelcome(first);
    },
    {
      initialProps: { first: true },
    },
  );
  const answered = renderHook(
    ({ first }) => {
      useCountWelcome(first);
    },
    {
      initialProps: { first: true },
    },
  );
  answered.rerender({ first: false });
  expect(trial.trackAction).not.toHaveBeenCalled();
  trial.collecting = true;
  answered.rerender({ first: false });
  expect(trial.trackAction).not.toHaveBeenCalled();
  seen.rerender({ first: true });
  seen.rerender({ first: true });
  expect(trial.trackAction.mock.calls.flat()).toEqual(['onboarding_started']);
});
