import { act, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { forgetSurveyCache, SurveyCard } from './survey-card';

const rpc = vi.hoisted(() => vi.fn().mockResolvedValue({ data: null, error: null }));
vi.mock('@/lib/supabase', () => ({ getSupabase: () => ({ rpc }) }));

afterEach(() => {
  forgetSurveyCache();
  vi.useRealTimers();
});

it('cancels a fleeting Home visit but still checks for a survey after the feed settles', async () => {
  vi.useFakeTimers();
  const ready = () => Promise.resolve();
  const first = render(<SurveyCard memberId="one" ready={ready} />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500);
  });
  first.unmount();
  render(<SurveyCard memberId="one" ready={ready} />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1199);
  });
  expect(rpc).not.toHaveBeenCalled();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(rpc).toHaveBeenCalledExactlyOnceWith('my_survey');
});

it('defers only a recent empty result for this member and rechecks without another reload', async () => {
  vi.useFakeTimers();
  rpc.mockClear();
  const show = (id: string) => render(<SurveyCard memberId={id} ready={() => Promise.resolve()} />);
  const wait = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const first = show('one');
  await wait(1200);
  first.unmount();
  // Returning from another tab keeps the in-memory answer even past 15 s.
  const revisit = show('one');
  await wait(20000);
  expect(rpc).toHaveBeenCalledTimes(1);
  revisit.unmount();
  // Simulate a new document with only the tab's recent negative check.
  forgetSurveyCache();
  sessionStorage.setItem('club:survey-empty', JSON.stringify({ memberId: 'one', at: Date.now() }));
  const again = show('one');
  await wait(14999);
  expect(rpc).toHaveBeenCalledTimes(1);
  await wait(1);
  expect(rpc).toHaveBeenCalledTimes(2);
  again.unmount();
  show('two');
  await wait(1200);
  expect(rpc).toHaveBeenCalledTimes(3);
});

it('does not save an empty check that finishes after sign-out', async () => {
  vi.useFakeTimers();
  rpc.mockClear();
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  }).then(() => ({ data: null, error: null }));
  rpc.mockReturnValueOnce(pending);
  const ready = () => Promise.resolve();
  const first = render(<SurveyCard memberId="one" ready={ready} />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1200);
  });
  first.unmount();
  forgetSurveyCache();
  finish();
  await pending;
  render(<SurveyCard memberId="one" ready={ready} />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1200);
  });
  expect(rpc).toHaveBeenCalledTimes(2);
});
